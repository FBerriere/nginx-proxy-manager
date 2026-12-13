import fs from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import errs from "../lib/error.js";
import { paths as geoPaths } from "../lib/geoip.js";
import { serial } from "../lib/serial.js";
import { defaultListenConfig, getTemplateData, isActive, paths } from "../lib/sni-passthrough.js";
import utils from "../lib/utils.js";
import { debug, nginx as logger } from "../logger.js";
import deadHostModel from "../models/dead_host.js";
import passthroughHostModel from "../models/passthrough_host.js";
import proxyHostModel from "../models/proxy_host.js";
import redirectionHostModel from "../models/redirection_host.js";
import { loadGeoState } from "./geo-policy-data.js";
import internalNginx from "./nginx.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Every host type whose config listens for HTTPS, with the relations its template needs
const httpsHostTypes = [
	["proxy_host", proxyHostModel, "[certificate, access_list.[clients,items]]"],
	["redirection_host", redirectionHostModel, "[certificate]"],
	["dead_host", deadHostModel, "[certificate]"],
];

/**
 * @param   {Error}  err
 * @returns {String}
 */
const nginxErrorMessage = (err) => {
	// The error_log line is a docker-ism false positive, see internalNginx.configure()
	return String(err?.message || err)
		.split("\n")
		.filter((line) => line.indexOf("/var/log/nginx/error.log") === -1)
		.join("\n")
		.trim();
};

/**
 * @param   {Array}  hosts
 * @returns {Promise<String|null>}  null when there is nothing to pass through
 */
const renderStreamConfig = async (hosts) => {
	if (!hosts.length) {
		return null;
	}
	const template = fs.readFileSync(`${__dirname}/../templates/sni_passthrough.conf`, { encoding: "utf8" });

	// Geo policies only once their config is in place: it is what loads the geoip2 module
	let geo;
	if (fs.existsSync(geoPaths.httpConfig) && fs.existsSync(geoPaths.database)) {
		const state = await loadGeoState();
		geo = { policies: state.policies, byHost: state.passthroughHosts };
	}

	const data = getTemplateData(hosts, internalNginx.ipv6Enabled(), geo);
	return utils.getRenderEngine().parseAndRender(template, data);
};

/**
 * Rewrites the config of every HTTPS host that is live right now, so its listen directives
 * match whether the passthrough is active. Hosts that are disabled or whose config failed
 * before have no config file and stay that way.
 *
 * @returns {Promise}
 */
const regenerateHttpsHosts = async () => {
	for (const [hostType, model, graph] of httpsHostTypes) {
		const rows = await model.query().where("is_deleted", 0).andWhere("enabled", 1).withGraphFetched(graph);

		for (const row of rows) {
			if (!fs.existsSync(internalNginx.getConfigName(hostType, row.id))) {
				continue;
			}
			try {
				await internalNginx.generateConfig(hostType, row);
			} catch (err) {
				// Its old config listens the other way and would stop nginx from loading at all
				logger.error(`Could not regenerate ${hostType} #${row.id}, taking it offline: ${err.message}`);
				await internalNginx.renameConfigAsError(hostType, row);
			}
		}
	}
};

/**
 * Puts the config files in the given state. Nothing is tested or reloaded here.
 *
 * @param   {String|null}  streamConfig  null turns the passthrough off
 * @returns {Promise}
 */
const writeState = async (streamConfig) => {
	const wasActive = isActive();
	const active = streamConfig !== null;

	if (active) {
		fs.writeFileSync(paths.streamConfig, streamConfig, { encoding: "utf8" });
		debug(logger, "Wrote config:", paths.streamConfig, streamConfig);
	} else {
		internalNginx.deleteFile(paths.streamConfig);
	}

	if (wasActive !== active) {
		logger.info(`SNI passthrough is now ${active ? "active" : "inactive"}, regenerating HTTPS hosts`);
		fs.writeFileSync(paths.defaultListenInclude, defaultListenConfig(active, internalNginx.ipv6Enabled()), {
			encoding: "utf8",
		});
		await regenerateHttpsHosts();
	}
};

/**
 * @param   {Number}  id
 * @param   {Object}  meta
 * @param   {Object}  changes
 * @returns {Promise<Object>}  the new meta
 */
const patchMeta = async (id, meta, changes) => {
	const newMeta = Object.assign({}, meta, changes);
	await passthroughHostModel.query().where("id", id).patch({ meta: newMeta });
	return newMeta;
};

/**
 * The passthrough hosts that belong in the config: enabled, and not refused by nginx before.
 * Hosts that failed stay out until they are saved again, otherwise one bad host would make
 * every later change fail too.
 *
 * @param   {Number}  [changedId]  is given another chance
 * @returns {Promise<{rows: Array, wanted: Array}>}
 */
const wantedHosts = async (changedId) => {
	const rows = await passthroughHostModel.query().where("is_deleted", 0).andWhere("enabled", 1).orderBy("id", "ASC");
	return { rows, wanted: rows.filter((row) => row.id === changedId || row.meta?.nginx_online !== false) };
};

/**
 * @param   {Number}  [changedId]
 * @returns {Promise<Object|null>}
 */
const apply = async (changedId) => {
	// If nginx is broken already, it isn't this change that broke it. Leave everything alone.
	await internalNginx.test();

	const { rows, wanted } = await wantedHosts(changedId);
	const changed = rows.find((row) => row.id === changedId) || null;

	const previous = isActive() ? fs.readFileSync(paths.streamConfig, { encoding: "utf8" }) : null;
	let meta = null;

	try {
		await writeState(await renderStreamConfig(wanted));
		await internalNginx.test();
		if (changed) {
			meta = await patchMeta(changed.id, changed.meta, { nginx_online: true, nginx_err: null });
		}
	} catch (err) {
		const message = nginxErrorMessage(err);
		logger.error(`SNI passthrough config was not accepted: ${message}`);

		// Go on without the host that was just changed, or failing that, back to how it was
		try {
			if (!changed) {
				throw err;
			}
			await writeState(await renderStreamConfig(wanted.filter((row) => row.id !== changed.id)));
			await internalNginx.test();
		} catch (_) {
			await writeState(previous);
		}

		if (!changed) {
			throw new errs.ConfigurationError(message);
		}
		meta = await patchMeta(changed.id, changed.meta, { nginx_online: false, nginx_err: message });
	}

	await internalNginx.reload();
	return meta;
};

const internalSniPassthrough = {
	/**
	 * Brings nginx in line with the passthrough hosts in the database: writes the stream config,
	 * moves the HTTPS hosts between port 443 and the unix socket when the first passthrough host
	 * appears or the last one goes, tests, and reloads.
	 *
	 * When the config is refused, the host that was just changed is left out and marked offline
	 * with nginx's error, like any other host whose config fails.
	 *
	 * @param   {Number}  [changedId]  the passthrough host that was created, updated or enabled
	 * @returns {Promise<Object|null>} the new meta of that host
	 */
	apply: (changedId) => serial(() => apply(changedId)),

	/**
	 * The stream config as it should be right now, for a caller that is already applying a
	 * change of its own (the geo policies) and tests and reloads nginx itself.
	 *
	 * @returns {Promise<String|null>}  null while the passthrough is not active
	 */
	currentStreamConfig: async () => {
		if (!isActive()) {
			return null;
		}
		const { wanted } = await wantedHosts();
		return renderStreamConfig(wanted);
	},
};

export default internalSniPassthrough;
