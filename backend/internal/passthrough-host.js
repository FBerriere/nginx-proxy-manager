import { execFile } from "node:child_process";
import fs from "node:fs";
import _ from "lodash";
import {
	certificateFiles,
	createSecret,
	deriveFromSecret,
	describeCertificate,
	hashToken,
	normaliseThumbprint,
	pkcs12Arguments,
	tokenMatches,
} from "../lib/certificate-sync.js";
import errs from "../lib/error.js";
import { isLoopToSelf, isValidServerName, normaliseServerNames } from "../lib/sni-passthrough.js";
import certificateModel from "../models/certificate.js";
import passthroughHostModel from "../models/passthrough_host.js";
import internalAuditLog from "./audit-log.js";
import internalHost from "./host.js";
import internalSniPassthrough from "./sni-passthrough.js";

const omissions = () => {
	return ["is_deleted", "owner.is_deleted", "certificate.is_deleted", "sync_token_hash", "sync_pfx_password"];
};

/**
 * What the API shows of a row: whether a sync token exists, never the secrets themselves
 *
 * @param   {Object}  row
 * @returns {Object}
 */
const present = (row) => {
	if (!row) {
		return row;
	}
	const shown = _.omit(row, omissions());
	shown.sync_enabled = !!row.sync_token_hash;
	return internalHost.cleanRowCertificateMeta(shown);
};

/**
 * @param   {Number|String}  certificateId  as it arrives from the API, where the shared schema
 *                                          also allows "new" and may hand a number over as text
 * @returns {Promise<Number>}  0 for no certificate
 * @throws  {ValidationError}
 */
const checkCertificate = async (certificateId) => {
	const id = typeof certificateId === "string" && /^[0-9]+$/.test(certificateId) ? Number(certificateId) : certificateId;
	if (!Number.isInteger(id) || id < 0) {
		throw new errs.ValidationError("Choose an existing certificate, or none");
	}
	if (id === 0) {
		return 0;
	}
	const certificate = await certificateModel.query().where("is_deleted", 0).andWhere("id", id).first();
	if (!certificate) {
		throw new errs.ValidationError("Certificate does not exist");
	}
	return id;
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
		thisData.certificate_id = await checkCertificate(thisData.certificate_id ?? 0);
		thisData.owner_user_id = access.token.getUserId(1);
		if (typeof thisData.meta === "undefined") {
			thisData.meta = {};
		}

		const row = await passthroughHostModel.query().insertAndFetch(thisData);

		// Configure nginx
		await internalSniPassthrough.apply(row.id);

		await internalAuditLog.add(access, {
			action: "created",
			object_type: "passthrough-host",
			object_id: row.id,
			meta: thisData,
		});

		return internalPassthroughHost.get(access, { id: row.id, expand: ["owner", "certificate"] });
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
		if (typeof thisData.certificate_id !== "undefined") {
			thisData.certificate_id = await checkCertificate(thisData.certificate_id);
		}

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

		return internalPassthroughHost.get(access, { id: row.id, expand: ["owner", "certificate"] });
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

		const row = present(await query);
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
	 * Makes the secret a backend needs to fetch this host's certificate. A previous one stops
	 * working. The secret is returned this once and can't be read back.
	 *
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @param   {Number}  data.id
	 * @returns {Promise<{secret: String}>}
	 */
	createSyncSecret: async (access, data) => {
		await access.can("passthrough_hosts:update", data.id);
		const row = await internalPassthroughHost.get(access, { id: data.id });

		const secret = createSecret();
		const { token, pfxPassword } = deriveFromSecret(secret);
		await passthroughHostModel
			.query()
			.where("id", row.id)
			.patch({ sync_token_hash: hashToken(token), sync_pfx_password: pfxPassword });

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "passthrough-host",
			object_id: row.id,
			meta: { domain_names: row.domain_names, sync_enabled: true },
		});

		return { secret };
	},

	/**
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @param   {Number}  data.id
	 * @returns {Promise<Boolean>}
	 */
	deleteSyncSecret: async (access, data) => {
		await access.can("passthrough_hosts:update", data.id);
		const row = await internalPassthroughHost.get(access, { id: data.id });

		await passthroughHostModel.query().where("id", row.id).patch({ sync_token_hash: null, sync_pfx_password: null });

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "passthrough-host",
			object_id: row.id,
			meta: { domain_names: row.domain_names, sync_enabled: false },
		});

		return true;
	},

	/**
	 * The certificate of a passthrough host as a PKCS#12 file, for the backend that has to
	 * install it. There is no user here: whoever has the host's sync token may have it.
	 *
	 * @param   {Object}   data
	 * @param   {Number}   data.id
	 * @param   {String}   data.token
	 * @param   {String}   [data.have]    thumbprint the backend has installed already
	 * @param   {Boolean}  [data.legacy]  encryption older Windows versions can open
	 * @returns {Promise<{thumbprint: String, expires: String, pfx: Buffer|null}>}  pfx is null when it has it
	 */
	getCertificateForSync: async (data) => {
		const row = await passthroughHostModel.query().where("is_deleted", 0).andWhere("id", data.id).first();

		// The same answer for a host that doesn't exist, has no token, or a wrong token
		if (!row || !tokenMatches(data.token, row.sync_token_hash)) {
			throw new errs.PermissionError("Permission Denied");
		}

		const certificate = row.certificate_id
			? await certificateModel.query().where("is_deleted", 0).andWhere("id", row.certificate_id).first()
			: null;
		const files = certificate ? certificateFiles(certificate) : null;
		if (!files || !fs.existsSync(files.cert) || !fs.existsSync(files.key)) {
			throw new errs.ItemNotFoundError("certificate");
		}

		const described = describeCertificate(fs.readFileSync(files.cert));
		if (normaliseThumbprint(data.have) === described.thumbprint) {
			return { ...described, pfx: null };
		}

		const pfx = await new Promise((resolve, reject) => {
			execFile(
				"openssl",
				pkcs12Arguments(files, `npm-passthrough-host-${row.id}`, !!data.legacy, "NPM_PFX_PASSWORD"),
				{
					env: { ...process.env, NPM_PFX_PASSWORD: row.sync_pfx_password },
					encoding: "buffer",
					maxBuffer: 4 * 1024 * 1024,
				},
				(err, stdout, stderr) => {
					if (err) {
						reject(new errs.CommandError(String(stderr), 1, err));
					} else {
						resolve(stdout);
					}
				},
			);
		});

		return { ...described, pfx };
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

		const rows = (await query).map(present);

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
