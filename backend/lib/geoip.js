import { isTokenSafe } from "./nginx-values.js";

/**
 * Geo policies: allow or refuse visitors by the country of their address, per host.
 *
 * nginx looks the country up in a MaxMind-format database with the geoip2 module, which the
 * image ships but doesn't load. Everything needed is generated into /data/nginx/geoip, and
 * nothing is generated while no policy exists, so nothing changes for anyone who has none:
 *
 * - root.conf loads the module
 * - http.conf has the lookup and, per policy, a variable that is 1 for refused visitors
 * - policy_<id>.conf is what a host with that policy includes
 */
export const paths = {
	// The country database
	database: "/data/geoip/country.mmdb",
	configDir: "/data/nginx/geoip",
	rootConfig: "/data/nginx/geoip/root.conf",
	httpConfig: "/data/nginx/geoip/http.conf",
	policyConfig: (id) => `/data/nginx/geoip/policy_${id}.conf`,
	// Where refused passthrough connections go to be closed
	rejectSocket: "/run/nginx/npm-reject.sock",
	// docs/advanced-config tells people to load the module here themselves
	userRootConfig: "/data/nginx/custom/root_top.conf",
};

export const modules = [
	"/usr/lib/nginx/modules/ngx_http_geoip2_module.so",
	"/usr/lib/nginx/modules/ngx_stream_geoip2_module.so",
];

export const MODE_ALLOW = "allow";
export const MODE_BLOCK = "block";

/**
 * @param   {String}  code
 * @returns {Boolean}
 */
export const isValidCountry = (code) => typeof code === "string" && /^[A-Z]{2}$/.test(code);

/**
 * Upper case, sorted, without duplicates
 *
 * @param   {Array}  countries
 * @returns {Array}
 */
export const normaliseCountries = (countries) => {
	const seen = new Set();
	for (const code of countries || []) {
		if (typeof code === "string") {
			seen.add(code.trim().toUpperCase());
		}
	}
	return [...seen].sort();
};

/**
 * A policy as the templates need it. Values end up in nginx config as-is, so anything that
 * isn't exactly an id, a mode or a country code is refused here, whatever the API let in.
 *
 * In "allow" mode only the listed countries get in, in "block" mode all but the listed ones.
 * An address the database has no country for (private ranges, for one) always gets in:
 * refusing those would lock people out of their own network.
 *
 * @param   {Object}  policy
 * @returns {{id: Number, refuse_default: Number, refuse_listed: Number, countries: Array}}
 * @throws  {Error}
 */
export const getPolicyData = (policy) => {
	const id = policy.id;
	if (!Number.isInteger(id) || id < 1) {
		throw new Error(`Geo Policy has an invalid id: ${JSON.stringify(policy.id)}`);
	}
	if (policy.mode !== MODE_ALLOW && policy.mode !== MODE_BLOCK) {
		throw new Error(`Geo Policy #${id} has an invalid mode: ${JSON.stringify(policy.mode)}`);
	}
	const countries = normaliseCountries(policy.countries);
	if (!countries.length) {
		throw new Error(`Geo Policy #${id} has no countries`);
	}
	for (const code of countries) {
		if (!isValidCountry(code)) {
			throw new Error(`Geo Policy #${id}: ${JSON.stringify(code)} is not a country code`);
		}
	}

	return {
		id,
		refuse_default: policy.mode === MODE_ALLOW ? 1 : 0,
		refuse_listed: policy.mode === MODE_ALLOW ? 0 : 1,
		countries,
	};
};

/**
 * @param   {Array}   policies
 * @param   {String}  [database]
 * @returns {Object}
 */
export const getHttpTemplateData = (policies, database = paths.database) => {
	if (!isTokenSafe(database)) {
		throw new Error("GeoIP database path is not allowed in nginx config");
	}
	return { database, policies: policies.map(getPolicyData) };
};

/**
 * The load_module lines, leaving out a module the user's own root_top.conf loads already:
 * nginx refuses to start when a module is loaded twice.
 *
 * @param   {String}  userRootConfig  contents of /data/nginx/custom/root_top.conf, or ""
 * @returns {String}
 */
export const rootConfig = (userRootConfig) => {
	const loaded = (userRootConfig || "")
		.split("\n")
		.filter((line) => /^\s*load_module\s/.test(line))
		.join("\n");
	return modules
		.filter((module) => !loaded.includes(module.split("/").pop()))
		.map((module) => `load_module ${module};\n`)
		.join("");
};

/**
 * DB-IP publishes its free country database once a month, under the month's name. Early in a
 * month the new one may not be there yet, so the previous month is the fallback.
 *
 * @param   {Date}  now
 * @returns {Array<String>}
 */
export const databaseUrls = (now) => {
	const name = (date) =>
		`https://download.db-ip.com/free/dbip-country-lite-${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}.mmdb.gz`;
	const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
	return [name(now), name(previous)];
};
