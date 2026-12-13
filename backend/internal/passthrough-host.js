import _ from "lodash";
import errs from "../lib/error.js";
import { isLoopToSelf, isValidServerName, normaliseServerNames } from "../lib/sni-passthrough.js";
import utils from "../lib/utils.js";
import passthroughHostModel from "../models/passthrough_host.js";
import internalAuditLog from "./audit-log.js";
import internalSniPassthrough from "./sni-passthrough.js";

const omissions = () => {
	return ["is_deleted", "owner.is_deleted"];
};

/**
 * @param   {Array}   domainNames
 * @param   {Number}  [ignoreId]
 * @returns {Promise<Array>}  lower case, without duplicates
 * @throws  {ValidationError}
 */
const checkDomainNames = async (domainNames, ignoreId) => {
	const names = normaliseServerNames(domainNames);

	if (!names.length) {
		throw new errs.ValidationError("At least one domain name is required");
	}
	for (const name of names) {
		if (!isValidServerName(name)) {
			throw new errs.ValidationError(`${name} is not a valid domain name for a passthrough host`);
		}
	}

	const rows = await passthroughHostModel.query().where("is_deleted", 0);
	for (const row of rows) {
		if (row.id === ignoreId) {
			continue;
		}
		const taken = normaliseServerNames(row.domain_names).find((name) => names.includes(name));
		if (taken) {
			throw new errs.ValidationError(`${taken} is already in use`);
		}
	}

	return names;
};

/**
 * @param   {String}  host
 * @param   {Number}  port
 * @throws  {ValidationError}
 */
const checkForwarding = (host, port) => {
	if (isLoopToSelf(host, port)) {
		throw new errs.ValidationError("A passthrough host cannot forward to port 443 of this server itself");
	}
};

const internalPassthroughHost = {
	/**
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @returns {Promise}
	 */
	create: async (access, data) => {
		await access.can("passthrough_hosts:create", data);

		const thisData = structuredClone(data);
		thisData.domain_names = await checkDomainNames(thisData.domain_names);
		checkForwarding(thisData.forwarding_host, thisData.forwarding_port);
		thisData.owner_user_id = access.token.getUserId(1);
		if (typeof thisData.meta === "undefined") {
			thisData.meta = {};
		}

		const row = await passthroughHostModel.query().insertAndFetch(thisData).then(utils.omitRow(omissions()));

		// Configure nginx
		await internalSniPassthrough.apply(row.id);

		await internalAuditLog.add(access, {
			action: "created",
			object_type: "passthrough-host",
			object_id: row.id,
			meta: thisData,
		});

		return internalPassthroughHost.get(access, { id: row.id, expand: ["owner"] });
	},

	/**
	 * @param  {Access}  access
	 * @param  {Object}  data
	 * @param  {Number}  data.id
	 * @return {Promise}
	 */
	update: async (access, data) => {
		await access.can("passthrough_hosts:update", data.id);

		const row = await internalPassthroughHost.get(access, { id: data.id });
		if (row.id !== data.id) {
			// Sanity check that something crazy hasn't happened
			throw new errs.InternalValidationError(
				`Passthrough Host could not be updated, IDs do not match: ${row.id} !== ${data.id}`,
			);
		}

		const thisData = structuredClone(data);
		if (typeof thisData.domain_names !== "undefined") {
			thisData.domain_names = await checkDomainNames(thisData.domain_names, row.id);
		}
		checkForwarding(
			thisData.forwarding_host ?? row.forwarding_host,
			thisData.forwarding_port ?? row.forwarding_port,
		);

		await passthroughHostModel.query().patchAndFetchById(row.id, thisData);

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "passthrough-host",
			object_id: row.id,
			// Add domain_names in case they aren't there, so that the audit log renders correctly
			meta: _.assign({}, { domain_names: row.domain_names }, thisData),
		});

		if (row.enabled) {
			await internalSniPassthrough.apply(row.id);
		}

		return internalPassthroughHost.get(access, { id: row.id, expand: ["owner"] });
	},

	/**
	 * @param  {Access}   access
	 * @param  {Object}   data
	 * @param  {Number}   data.id
	 * @param  {Array}    [data.expand]
	 * @param  {Array}    [data.omit]
	 * @return {Promise}
	 */
	get: async (access, data) => {
		const thisData = data || {};
		await access.can("passthrough_hosts:get", thisData.id);

		const query = passthroughHostModel
			.query()
			.where("is_deleted", 0)
			.andWhere("id", thisData.id)
			.allowGraph(passthroughHostModel.defaultAllowGraph)
			.first();

		if (typeof thisData.expand !== "undefined" && thisData.expand !== null) {
			query.withGraphFetched(`[${thisData.expand.join(", ")}]`);
		}

		const row = await query.then(utils.omitRow(omissions()));
		if (!row?.id) {
			throw new errs.ItemNotFoundError(thisData.id);
		}
		// Custom omissions
		if (typeof thisData.omit !== "undefined" && thisData.omit !== null) {
			return _.omit(row, thisData.omit);
		}
		return row;
	},

	/**
	 * @param {Access}  access
	 * @param {Object}  data
	 * @param {Number}  data.id
	 * @returns {Promise}
	 */
	delete: async (access, data) => {
		await access.can("passthrough_hosts:delete", data.id);

		const row = await internalPassthroughHost.get(access, { id: data.id });

		await passthroughHostModel.query().where("id", row.id).patch({ is_deleted: 1 });

		// Take it out of nginx
		await internalSniPassthrough.apply();

		await internalAuditLog.add(access, {
			action: "deleted",
			object_type: "passthrough-host",
			object_id: row.id,
			meta: _.omit(row, omissions()),
		});

		return true;
	},

	/**
	 * @param {Access}  access
	 * @param {Object}  data
	 * @param {Number}  data.id
	 * @returns {Promise}
	 */
	enable: async (access, data) => {
		await access.can("passthrough_hosts:update", data.id);

		const row = await internalPassthroughHost.get(access, { id: data.id, expand: ["owner"] });
		if (row.enabled) {
			throw new errs.ValidationError("Host is already enabled");
		}

		row.enabled = 1;
		await passthroughHostModel.query().where("id", row.id).patch({ enabled: 1 });

		// Configure nginx
		await internalSniPassthrough.apply(row.id);

		await internalAuditLog.add(access, {
			action: "enabled",
			object_type: "passthrough-host",
			object_id: row.id,
			meta: _.omit(row, omissions()),
		});

		return true;
	},

	/**
	 * @param {Access}  access
	 * @param {Object}  data
	 * @param {Number}  data.id
	 * @returns {Promise}
	 */
	disable: async (access, data) => {
		await access.can("passthrough_hosts:update", data.id);

		const row = await internalPassthroughHost.get(access, { id: data.id, expand: ["owner"] });
		if (!row.enabled) {
			throw new errs.ValidationError("Host is already disabled");
		}

		row.enabled = 0;
		await passthroughHostModel.query().where("id", row.id).patch({ enabled: 0 });

		// Take it out of nginx
		await internalSniPassthrough.apply();

		await internalAuditLog.add(access, {
			action: "disabled",
			object_type: "passthrough-host",
			object_id: row.id,
			meta: _.omit(row, omissions()),
		});

		return true;
	},

	/**
	 * All Passthrough Hosts
	 *
	 * @param   {Access}  access
	 * @param   {Array}   [expand]
	 * @param   {String}  [search_query]
	 * @returns {Promise}
	 */
	getAll: async (access, expand, search_query) => {
		await access.can("passthrough_hosts:list");

		const query = passthroughHostModel
			.query()
			.where("is_deleted", 0)
			.groupBy("id")
			.allowGraph(passthroughHostModel.defaultAllowGraph)
			.orderBy("id", "ASC");

		if (typeof expand !== "undefined" && expand !== null) {
			query.withGraphFetched(`[${expand.join(", ")}]`);
		}

		const rows = await query.then(utils.omitRows(omissions()));

		// Searched here rather than in SQL: domain_names is JSON, which each database compares differently
		if (typeof search_query === "string" && search_query.length > 0) {
			const needle = search_query.toLowerCase();
			return rows.filter((row) => {
				return (
					(row.domain_names || []).some((name) => name.toLowerCase().includes(needle)) ||
					`${row.forwarding_host}`.toLowerCase().includes(needle)
				);
			});
		}

		return rows;
	},
};

export default internalPassthroughHost;
