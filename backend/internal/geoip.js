import fs from "node:fs";
import https from "node:https";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { ProxyAgent } from "proxy-agent";
import errs from "../lib/error.js";
import { databaseUrls, getHttpTemplateData, getPolicyData, paths, rootConfig } from "../lib/geoip.js";
import { serial } from "../lib/serial.js";
import { paths as sniPaths } from "../lib/sni-passthrough.js";
import utils from "../lib/utils.js";
import { debug, nginx as logger } from "../logger.js";
import proxyHostModel from "../models/proxy_host.js";
import { loadGeoState } from "./geo-policy-data.js";
import internalNginx from "./nginx.js";
import internalSniPassthrough from "./sni-passthrough.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DAY = 24 * 60 * 60 * 1000;
// DB-IP publishes monthly
const MAX_AGE = 31 * DAY;

const readIfExists = (filename) => (fs.existsSync(filename) ? fs.readFileSync(filename, { encoding: "utf8" }) : null);

const writeOrDelete = (filename, content) => {
	if (content === null) {
		internalNginx.deleteFile(filename);
	} else {
		fs.writeFileSync(filename, content, { encoding: "utf8" });
		debug(logger, "Wrote config:", filename, content);
	}
};

const policyConfigFiles = () => {
	if (!fs.existsSync(paths.configDir)) {
		return [];
	}
	return fs
		.readdirSync(paths.configDir)
		.filter((name) => /^policy_[0-9]+\.conf$/.test(name))
		.map((name) => `${paths.configDir}/${name}`);
};

const render = (template, data) =>
	utils.getRenderEngine().parseAndRender(fs.readFileSync(`${__dirname}/../templates/${template}`, { encoding: "utf8" }), data);

const nginxErrorMessage = (err) =>
	String(err?.message || err)
		.split("\n")
		.filter((line) => line.indexOf("/var/log/nginx/error.log") === -1)
		.join("\n")
		.trim();

/**
 * @param   {String}  url
 * @param   {String}  target  written only when the whole download is a database
 * @returns {Promise}
 */
const downloadTo = (url, target) =>
	new Promise((resolve, reject) => {
		const temp = `${target}.download`;
		logger.info(`Fetching ${url}`);
		const request = https.get(url, { agent: new ProxyAgent(), timeout: 60000 }, (res) => {
			if (res.statusCode !== 200) {
				res.resume();
				reject(new Error(`${url} answered ${res.statusCode}`));
				return;
			}
			const stages = [res];
			if (/\.gz$/.test(new URL(url).pathname)) {
				stages.push(zlib.createGunzip());
			}
			stages.push(fs.createWriteStream(temp));
			pipeline(...stages)
				.then(() => {
					// Every MaxMind-format database ends with a metadata section that starts like this.
					// An error page or half a file doesn't have it.
					const size = fs.statSync(temp).size;
					const fd = fs.openSync(temp, "r");
					const tail = Buffer.alloc(Math.min(size, 128 * 1024));
					fs.readSync(fd, tail, 0, tail.length, size - tail.length);
					fs.closeSync(fd);
					if (!tail.includes(Buffer.from("\xab\xcd\xefMaxMind.com", "latin1"))) {
						throw new Error(`${url} is not a MaxMind-format database`);
					}
					fs.renameSync(temp, target);
					resolve();
				})
				.catch((err) => {
					internalNginx.deleteFile(temp);
					reject(err);
				});
		});
		request.on("timeout", () => request.destroy(new Error(`${url} timed out`)));
		request.on("error", reject);
	});

const internalGeoip = {
	interval: null,

	/**
	 * Checks once a day whether the database is due for a newer one
	 */
	initTimer: () => {
		if (process.env.GEOIP_AUTO_UPDATE === "false") {
			logger.info("GeoIP database updates are disabled by environment variable");
			return;
		}
		logger.info("GeoIP database Renewal Timer initialized");
		internalGeoip.interval = setInterval(internalGeoip.updateIfDue, DAY);
		// Not right at startup: let nginx and the rest come up first
		setTimeout(internalGeoip.updateIfDue, 60 * 1000).unref();
	},

	/**
	 * Only while geo policies exist: nobody else needs the database.
	 *
	 * @returns {Promise}
	 */
	updateIfDue: async () => {
		try {
			const status = internalGeoip.getDatabase();
			const { policies } = await loadGeoState();
			if (policies.length && (!status.exists || Date.now() - new Date(status.modified_on).getTime() > MAX_AGE)) {
				await internalGeoip.updateDatabase();
			}
		} catch (err) {
			logger.error(`GeoIP database update failed: ${err.message}`);
		}
	},

	/**
	 * @returns {{exists: Boolean, size: Number, modified_on: String|null}}
	 */
	getDatabase: () => {
		if (!fs.existsSync(paths.database)) {
			return { exists: false, size: 0, modified_on: null };
		}
		const stat = fs.statSync(paths.database);
		return { exists: true, size: stat.size, modified_on: stat.mtime.toISOString() };
	},

	/**
	 * Downloads the country database: from GEOIP_DATABASE_URL when set (any MaxMind-format
	 * country database, gzipped or not), otherwise the free one from DB-IP. nginx picks a new
	 * file up by itself.
	 *
	 * @returns {Promise<Object>}  see getDatabase()
	 */
	updateDatabase: async () => {
		fs.mkdirSync(dirname(paths.database), { recursive: true });
		const urls = process.env.GEOIP_DATABASE_URL ? [process.env.GEOIP_DATABASE_URL] : databaseUrls(new Date());

		let lastError;
		for (const url of urls) {
			try {
				await downloadTo(url, paths.database);
				logger.info("GeoIP database updated");
				return internalGeoip.getDatabase();
			} catch (err) {
				lastError = err;
				logger.warn(`GeoIP database download failed: ${err.message}`);
			}
		}
		throw new errs.InternalError(`The GeoIP database could not be downloaded: ${lastError.message}`);
	},

	/**
	 * Brings nginx in line with the geo policies in the database: the module, the lookup, one
	 * include file per policy, the hosts that gained or lost a policy, and the passthrough
	 * hosts' stream config. Tested as a whole; when nginx refuses it, every file goes back to
	 * what it was and the error is thrown, for the caller to undo its change to the database.
	 *
	 * @param   {Array<Number>}  [proxyHostIds]  proxy hosts whose policy changed
	 * @returns {Promise}
	 */
	apply: (proxyHostIds) =>
		serial(async () => {
			// If nginx is broken already, it isn't this change that broke it. Leave everything alone.
			await internalNginx.test();

			const state = await loadGeoState();
			const active = state.policies.length > 0;

			if (active && !fs.existsSync(paths.database)) {
				await internalGeoip.updateDatabase();
			}

			// Hosts to regenerate: the ones named, and any with a policy whose config doesn't
			// include it yet
			const hostIds = new Set(proxyHostIds || []);
			for (const [hostId, policyId] of state.proxyHosts) {
				const config = readIfExists(internalNginx.getConfigName("proxy_host", hostId));
				if (config !== null && !config.includes(paths.policyConfig(policyId).replace(".conf", "[.]conf"))) {
					hostIds.add(hostId);
				}
			}
			const hosts = hostIds.size
				? await proxyHostModel
						.query()
						.where("is_deleted", 0)
						.andWhere("enabled", 1)
						.whereIn("id", [...hostIds])
						.withGraphFetched("[certificate, access_list.[clients,items]]")
				: [];
			const liveHosts = hosts.filter((host) => fs.existsSync(internalNginx.getConfigName("proxy_host", host.id)));

			// Everything that is about to change, to put back if nginx refuses it
			const before = new Map();
			for (const filename of [paths.rootConfig, paths.httpConfig, sniPaths.streamConfig, ...policyConfigFiles()]) {
				before.set(filename, readIfExists(filename));
			}
			for (const host of liveHosts) {
				const filename = internalNginx.getConfigName("proxy_host", host.id);
				before.set(filename, readIfExists(filename));
			}

			try {
				fs.mkdirSync(paths.configDir, { recursive: true });
				for (const filename of policyConfigFiles()) {
					internalNginx.deleteFile(filename);
				}
				if (active) {
					writeOrDelete(paths.rootConfig, rootConfig(readIfExists(paths.userRootConfig)));
					writeOrDelete(paths.httpConfig, await render("geoip_http.conf", getHttpTemplateData(state.policies)));
					for (const policy of state.policies) {
						writeOrDelete(paths.policyConfig(policy.id), await render("geoip_policy.conf", getPolicyData(policy)));
					}
				} else {
					writeOrDelete(paths.rootConfig, null);
					writeOrDelete(paths.httpConfig, null);
				}

				for (const host of liveHosts) {
					await internalNginx.generateConfig("proxy_host", host);
				}

				const streamConfig = await internalSniPassthrough.currentStreamConfig();
				if (streamConfig !== null) {
					writeOrDelete(sniPaths.streamConfig, streamConfig);
				}

				await internalNginx.test();
			} catch (err) {
				const message = nginxErrorMessage(err);
				logger.error(`Geo policy config was not accepted: ${message}`);
				for (const [filename, content] of before) {
					writeOrDelete(filename, content);
				}
				throw new errs.ConfigurationError(message);
			}

			await internalNginx.reload();
		}),
};

export default internalGeoip;
