import _ from "lodash";
import errs from "../lib/error.js";
import { isValidCountry, MODE_ALLOW, MODE_BLOCK, normaliseCountries } from "../lib/geoip.js";
import utils from "../lib/utils.js";
import geoPolicyModel from "../models/geo_policy.js";
import geoPolicyHostModel from "../models/geo_policy_host.js";
import passthroughHostModel from "../models/passthrough_host.js";
import proxyHostModel from "../models/proxy_host.js";
import internalAuditLog from "./audit-log.js";
import { HOST_TYPE_PASSTHROUGH, HOST_TYPE_PROXY } from "./geo-policy-data.js";
import internalGeoip from "./geoip.js";

const omissions = () => {
	return ["is_deleted", "owner.is_deleted", "hosts"];
};

const hostModels = {
	[HOST_TYPE_PROXY]: proxyHostModel,
	[HOST_TYPE_PASSTHROUGH]: passthroughHostModel,
};

/**
 * A row as the API shows it, with the hosts it applies to
 *
 * @param   {Object}  row    with "hosts" fetched
 * @returns {Object}
 */
const present = (row) => {
	const shown = _.omit(row, omissions());
	const ids = (hostType) =>
		(row.hosts || [])
			.filter((link) => link.host_type === hostType)
			.map((link) => link.host_id)
			.sort((a, b) => a - b);
	shown.proxy_host_ids = ids(HOST_TYPE_PROXY);
	shown.passthrough_host_ids = ids(HOST_TYPE_PASSTHROUGH);
	return shown;
};

/**
 * @param   {Object}  data
 * @returns {Object}  the fields of the policy itself, checked
 * @throws  {ValidationError}
 */
const checkPolicy = (data) => {
	const checked = {};

	if (typeof data.name !== "undefined") {
		checked.name = String(data.name).trim();
		if (!checked.name) {
			throw new errs.ValidationError("A name is required");
		}
	}
	if (typeof data.mode !== "undefined") {
		if (data.mode !== MODE_ALLOW && data.mode !== MODE_BLOCK) {
			throw new errs.ValidationError("Mode must be allow or block");
		}
		checked.mode = data.mode;
	}
	if (typeof data.countries !== "undefined") {
		checked.countries = normaliseCountries(data.countries);
		if (!checked.countries.length) {
			throw new errs.ValidationError("At least one country is required");
		}
		const invalid = checked.countries.find((code) => !isValidCountry(code));
		if (invalid) {
			throw new errs.ValidationError(`${invalid} is not a country code`);
		}
	}
	if (typeof data.meta !== "undefined") {
		checked.meta = data.meta;
	}

	return checked;
};

/**
 * @param   {String}  hostType
 * @param   {Array}   hostIds
 * @param   {Number}  [policyId]  the policy being saved
 * @returns {Promise<Array>}  the ids, without duplicates
 * @throws  {ValidationError}
 */
const checkHosts = async (hostType, hostIds, policyId) => {
	const ids = [...new Set(hostIds || [])];
	if (!ids.length) {
		return ids;
	}

	const existing = await hostModels[hostType].query().where("is_deleted", 0).whereIn("id", ids).select("id");
	const missing = ids.find((id) => !existing.some((row) => row.id === id));
	if (missing) {
		throw new errs.ValidationError(`${hostType === HOST_TYPE_PROXY ? "Proxy" : "Passthrough"} Host #${missing} does not exist`);
	}

	// One policy per host: two could contradict each other
	const taken = await geoPolicyHostModel
		.query()
		.join("geo_policy", "geo_policy.id", "geo_policy_host.geo_policy_id")
		.where("geo_policy.is_deleted", 0)
		.andWhere("geo_policy_host.host_type", hostType)
		.whereIn("geo_policy_host.host_id", ids)
		.select("geo_policy_host.host_id", "geo_policy_host.geo_policy_id", "geo_policy.name");
	const other = taken.find((link) => link.geo_policy_id !== policyId);
	if (other) {
		throw new errs.ValidationError(
			`${hostType === HOST_TYPE_PROXY ? "Proxy" : "Passthrough"} Host #${other.host_id} already has the Geo Policy "${other.name}"`,
		);
	}

	return ids;
};

/**
 * @param   {Number}  policyId
 * @returns {Promise<Array>}  the links as plain objects
 */
const getLinks = async (policyId) => {
	const links = await geoPolicyHostModel.query().where("geo_policy_id", policyId);
	return links.map((link) => ({ geo_policy_id: link.geo_policy_id, host_type: link.host_type, host_id: link.host_id }));
};

/**
 * @param   {Number}  policyId
 * @param   {Array}   links  plain objects
 * @returns {Promise}
 */
const setLinks = async (policyId, links) => {
	await geoPolicyHostModel.query().where("geo_policy_id", policyId).delete();
	for (const link of links) {
		await geoPolicyHostModel.query().insert(link);
	}
};

const proxyIds = (links) => links.filter((link) => link.host_type === HOST_TYPE_PROXY).map((link) => link.host_id);

/**
 * Applies to nginx, and when nginx refuses, runs undo and reports nginx's error.
 *
 * @param   {Array}     proxyHostIds
 * @param   {Function}  undo  async, puts the database back
 * @returns {Promise}
 */
const applyOrUndo = async (proxyHostIds, undo) => {
	try {
		await internalGeoip.apply(proxyHostIds);
	} catch (err) {
		await undo();
		throw new errs.ValidationError(`The Geo Policy could not be applied: ${err.message}`);
	}
};

const internalGeoPolicy = {
	/**
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @returns {Promise}
	 */
	create: async (access, data) => {
		await access.can("geo_policies:create", data);

		const policy = checkPolicy({ meta: {}, ...data });
		const proxyHosts = await checkHosts(HOST_TYPE_PROXY, data.proxy_host_ids);
		const passthroughHosts = await checkHosts(HOST_TYPE_PASSTHROUGH, data.passthrough_host_ids);
		policy.owner_user_id = access.token.getUserId(1);

		const row = await geoPolicyModel.query().insertAndFetch(policy);
		const links = [
			...proxyHosts.map((id) => ({ geo_policy_id: row.id, host_type: HOST_TYPE_PROXY, host_id: id })),
			...passthroughHosts.map((id) => ({ geo_policy_id: row.id, host_type: HOST_TYPE_PASSTHROUGH, host_id: id })),
		];
		await setLinks(row.id, links);

		await applyOrUndo(proxyHosts, async () => {
			await setLinks(row.id, []);
			await geoPolicyModel.query().deleteById(row.id);
		});

		await internalAuditLog.add(access, {
			action: "created",
			object_type: "geo-policy",
			object_id: row.id,
			meta: data,
		});

		return internalGeoPolicy.get(access, { id: row.id, expand: ["owner"] });
	},

	/**
	 * @param  {Access}  access
	 * @param  {Object}  data
	 * @param  {Number}  data.id
	 * @return {Promise}
	 */
	update: async (access, data) => {
		await access.can("geo_policies:update", data.id);

		const before = await geoPolicyModel.query().where("is_deleted", 0).andWhere("id", data.id).first();
		if (!before) {
			throw new errs.ItemNotFoundError(data.id);
		}
		const linksBefore = await getLinks(before.id);

		const policy = checkPolicy(data);
		let links = linksBefore;
		if (typeof data.proxy_host_ids !== "undefined") {
			const ids = await checkHosts(HOST_TYPE_PROXY, data.proxy_host_ids, before.id);
			links = [
				...links.filter((link) => link.host_type !== HOST_TYPE_PROXY),
				...ids.map((id) => ({ geo_policy_id: before.id, host_type: HOST_TYPE_PROXY, host_id: id })),
			];
		}
		if (typeof data.passthrough_host_ids !== "undefined") {
			const ids = await checkHosts(HOST_TYPE_PASSTHROUGH, data.passthrough_host_ids, before.id);
			links = [
				...links.filter((link) => link.host_type !== HOST_TYPE_PASSTHROUGH),
				...ids.map((id) => ({ geo_policy_id: before.id, host_type: HOST_TYPE_PASSTHROUGH, host_id: id })),
			];
		}

		if (Object.keys(policy).length) {
			await geoPolicyModel.query().where("id", before.id).patch(policy);
		}
		await setLinks(before.id, links);

		// Hosts that gained or lost the policy both need their config regenerated
		const affected = [...new Set([...proxyIds(linksBefore), ...proxyIds(links)])];
		await applyOrUndo(affected, async () => {
			await geoPolicyModel
				.query()
				.where("id", before.id)
				.patch({ name: before.name, mode: before.mode, countries: before.countries, meta: before.meta });
			await setLinks(before.id, linksBefore);
		});

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "geo-policy",
			object_id: before.id,
			meta: { name: before.name, ...data },
		});

		return internalGeoPolicy.get(access, { id: before.id, expand: ["owner"] });
	},

	/**
	 * @param  {Access}   access
	 * @param  {Object}   data
	 * @param  {Number}   data.id
	 * @param  {Array}    [data.expand]
	 * @return {Promise}
	 */
	get: async (access, data) => {
		const thisData = data || {};
		await access.can("geo_policies:get", thisData.id);

		const query = geoPolicyModel
			.query()
			.where("is_deleted", 0)
			.andWhere("id", thisData.id)
			.allowGraph("[owner,hosts]")
			.withGraphFetched(`[${["hosts", ...(thisData.expand || [])].join(", ")}]`)
			.first();

		const row = await query;
		if (!row?.id) {
			throw new errs.ItemNotFoundError(thisData.id);
		}
		return present(row);
	},

	/**
	 * @param {Access}  access
	 * @param {Object}  data
	 * @param {Number}  data.id
	 * @returns {Promise}
	 */
	delete: async (access, data) => {
		await access.can("geo_policies:delete", data.id);

		const row = await internalGeoPolicy.get(access, { id: data.id });
		const links = await getLinks(row.id);

		await geoPolicyModel.query().where("id", row.id).patch({ is_deleted: 1 });

		await applyOrUndo(proxyIds(links), async () => {
			await geoPolicyModel.query().where("id", row.id).patch({ is_deleted: 0 });
		});

		// Its hosts are free for another policy again
		await setLinks(row.id, []);

		await internalAuditLog.add(access, {
			action: "deleted",
			object_type: "geo-policy",
			object_id: row.id,
			meta: _.omit(row, omissions()),
		});

		return true;
	},

	/**
	 * All Geo Policies
	 *
	 * @param   {Access}  access
	 * @param   {Array}   [expand]
	 * @returns {Promise}
	 */
	getAll: async (access, expand) => {
		await access.can("geo_policies:list");

		const rows = await geoPolicyModel
			.query()
			.where("is_deleted", 0)
			.allowGraph("[owner,hosts]")
			.withGraphFetched(`[${["hosts", ...(expand || [])].join(", ")}]`)
			.orderBy("name", "ASC");

		return rows.map(present).map((row) => utils.omitRow(["owner.is_deleted"])(row));
	},

	/**
	 * @param   {Access}  access
	 * @returns {Promise<Object>}
	 */
	getDatabase: async (access) => {
		await access.can("geo_policies:list");
		return internalGeoip.getDatabase();
	},

	/**
	 * @param   {Access}  access
	 * @returns {Promise<Object>}
	 */
	updateDatabase: async (access) => {
		await access.can("geo_policies:update");
		return internalGeoip.updateDatabase();
	},
};

export default internalGeoPolicy;
