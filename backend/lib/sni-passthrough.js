import fs from "node:fs";
import net from "node:net";
import { getPolicyData, paths as geoPaths } from "./geoip.js";
import { isTokenSafe } from "./nginx-values.js";

/**
 * SNI passthrough: the nginx stream module takes over port 443, reads the server name from the
 * TLS ClientHello without decrypting anything, and hands the connection either to a passthrough
 * host's backend (which does its own TLS, e.g. a Remote Desktop Gateway) or to the HTTPS hosts.
 *
 * The HTTPS hosts then can't listen on 443 themselves, so they listen on a unix socket instead
 * and get the client address through the PROXY protocol. A unix socket rather than a loopback
 * port, because a stream or proxy host can forward to a loopback port, and whoever can reach a
 * PROXY protocol listener chooses the client address nginx believes.
 *
 * It is active exactly when the stream config below exists. Nothing changes for anyone who has
 * no passthrough hosts.
 */
export const paths = {
	// Lives in the directory nginx.conf already includes for streams
	streamConfig: "/data/nginx/stream/sni_passthrough.conf",
	// Listen directives of the baked-in default HTTPS server (conf.d/default.conf)
	defaultListenInclude: "/etc/nginx/conf.d/include/listen-https-default.conf",
	httpsSocket: "/run/nginx/npm-https.sock",
	passthroughSocket: "/run/nginx/npm-passthrough.sock",
};

/**
 * @returns {Boolean}
 */
export const isActive = () => fs.existsSync(paths.streamConfig);

// A DNS host name as it appears in SNI, optionally with a leading wildcard label. Strict on
// purpose: the names become keys of an nginx map, where "default", "include", "hostnames",
// "volatile" and anything starting with "~" mean something else. Requiring a dot rules those out.
const hostnamePattern = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * @param   {String}  name
 * @returns {Boolean}
 */
export const isValidServerName = (name) =>
	typeof name === "string" && name.length <= 253 && hostnamePattern.test(name);

/**
 * Lower case, trimmed, without duplicates
 *
 * @param   {Array}  names
 * @returns {Array}
 */
export const normaliseServerNames = (names) => {
	const seen = new Set();
	for (const name of names || []) {
		if (typeof name === "string") {
			seen.add(name.trim().toLowerCase());
		}
	}
	return [...seen];
};

/**
 * Number.parseInt reads "443; listen 81" as 443. Only whole numbers, as a number or as digits.
 *
 * @param   {*}  value
 * @returns {Number}  NaN when it isn't one
 */
const strictInt = (value) => {
	if (typeof value === "number") {
		return Number.isInteger(value) ? value : Number.NaN;
	}
	return typeof value === "string" && /^[0-9]+$/.test(value) ? Number.parseInt(value, 10) : Number.NaN;
};

/**
 * A backend on this machine's own port 443 would be handed straight back to the passthrough,
 * and loop until nginx runs out of connections.
 *
 * @param   {String}  host
 * @param   {Number}  port
 * @returns {Boolean}
 */
export const isLoopToSelf = (host, port) => {
	if (strictInt(port) !== 443 || typeof host !== "string") {
		return false;
	}
	const h = host.trim().toLowerCase();
	return h === "localhost" || h === "::1" || h === "0.0.0.0" || h === "::" || /^127\./.test(h);
};

/**
 * The listen directives for the baked-in default HTTPS server
 *
 * @param   {Boolean}  active
 * @param   {Boolean}  ipv6
 * @returns {String}
 */
export const defaultListenConfig = (active, ipv6) => {
	if (active) {
		return `listen unix:${paths.httpsSocket} ssl proxy_protocol;\n`;
	}
	// 50-ipv6.sh toggles the commented line on container start, same as in the host configs
	return `listen 443 ssl;\n${ipv6 ? "" : "#"}listen [::]:443 ssl;\n`;
};

/**
 * Checks and shapes the hosts for the stream template. Every value ends up in nginx config
 * as-is, so anything that could end or change a token is refused here, whatever the API let in.
 *
 * @param   {Array}    hosts
 * @param   {Boolean}  ipv6
 * @param   {Object}   [geo]           geo policies, when the GeoIP database is there to use
 * @param   {Array}    [geo.policies]  rows
 * @param   {Map}      [geo.byHost]    passthrough host id => geo policy id
 * @returns {Object}
 * @throws  {Error}
 */
export const getTemplateData = (hosts, ipv6, geo) => {
	const usedPolicies = new Map();
	const taken = new Map();
	const rendered = [];

	for (const host of hosts) {
		const id = strictInt(host.id);
		if (!Number.isInteger(id) || id < 1) {
			throw new Error(`Passthrough Host has an invalid id: ${JSON.stringify(host.id)}`);
		}

		const names = normaliseServerNames(host.domain_names);
		if (!names.length) {
			throw new Error(`Passthrough Host #${id} has no domain names`);
		}
		for (const name of names) {
			if (!isValidServerName(name)) {
				throw new Error(`Passthrough Host #${id}: domain name ${JSON.stringify(name)} is not allowed`);
			}
			if (taken.has(name)) {
				throw new Error(
					`Passthrough Host #${id}: domain name ${name} is already used by Passthrough Host #${taken.get(name)}`,
				);
			}
			taken.set(name, id);
		}

		const port = strictInt(host.forwarding_port);
		if (!Number.isInteger(port) || port < 1 || port > 65535) {
			throw new Error(`Passthrough Host #${id} has an invalid forwarding port`);
		}
		if (!isTokenSafe(host.forwarding_host) || /[$/]/.test(host.forwarding_host)) {
			throw new Error(
				`Passthrough Host #${id}: forwarding host ${JSON.stringify(host.forwarding_host)} is not allowed`,
			);
		}

		// A policy that was deleted since leaves the host open, like a host without one
		const policy = geo?.policies?.find((row) => row.id === geo.byHost?.get(id));
		if (policy) {
			usedPolicies.set(policy.id, getPolicyData(policy));
		}

		rendered.push({
			id,
			geo_policy_id: policy ? policy.id : 0,
			domain_names: names,
			// nginx needs the brackets to tell an IPv6 address from its port
			forwarding_host: net.isIPv6(host.forwarding_host) ? `[${host.forwarding_host}]` : host.forwarding_host,
			forwarding_port: port,
		});
	}

	return {
		ipv6: !!ipv6,
		https_socket: paths.httpsSocket,
		passthrough_socket: paths.passthroughSocket,
		hosts: rendered,
		// Only when a host here has a policy: without one the stream config has no need for the
		// geoip2 module, and must not depend on it being loaded
		geo: usedPolicies.size
			? {
					database: geoPaths.database,
					reject_socket: geoPaths.rejectSocket,
					policies: [...usedPolicies.values()].sort((a, b) => a.id - b.id),
				}
			: null,
	};
};
