/**
 * Geo policies: what ends up in nginx config, and that nothing does for hosts without one.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
	databaseUrls,
	getHttpTemplateData,
	getPolicyData,
	isValidCountry,
	modules,
	normaliseCountries,
	paths,
	rootConfig,
} from "../lib/geoip.js";
import { getTemplateData } from "../lib/sni-passthrough.js";
import utils from "../lib/utils.js";

const TEMPLATES = new URL("../templates/", import.meta.url);

const render = (template, data) =>
	utils.getRenderEngine().parseAndRender(fs.readFileSync(new URL(template, TEMPLATES), "utf8"), data);

const directives = (text) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith("#"));

const policy = (overrides = {}) => ({ id: 3, mode: "allow", countries: ["BE", "NL"], ...overrides });

describe("countries", () => {
	it("are two capital letters", () => {
		for (const code of ["BE", "NL", "US"]) {
			assert.equal(isValidCountry(code), true);
		}
		for (const code of ["be", "BEL", "B", "", "B;", "B E", "default", null, 1]) {
			assert.equal(isValidCountry(code), false, String(code));
		}
	});

	it("are stored upper case, sorted, once", () => {
		assert.deepEqual(normaliseCountries(["nl", "BE", " be ", "Lu"]), ["BE", "LU", "NL"]);
	});
});

describe("policy", () => {
	it("in allow mode refuses everyone but the listed countries", () => {
		assert.deepEqual(getPolicyData(policy()), { id: 3, refuse_default: 1, refuse_listed: 0, countries: ["BE", "NL"] });
	});

	it("in block mode refuses only the listed countries", () => {
		assert.deepEqual(getPolicyData(policy({ mode: "block", countries: ["CN"] })), {
			id: 3,
			refuse_default: 0,
			refuse_listed: 1,
			countries: ["CN"],
		});
	});

	it("is refused when anything in it could add nginx directives", () => {
		for (const bad of [
			{ countries: ["BE; return 200"] },
			{ countries: ["default"] },
			{ countries: ["~."] },
			{ countries: ['"'] },
			{ countries: [] },
			{ mode: "allow; }" },
			{ mode: undefined },
			{ id: "3; }" },
			{ id: "3" },
			{ id: 0 },
		]) {
			assert.throws(() => getPolicyData(policy(bad)), /Geo Policy/, JSON.stringify(bad));
		}
	});
});

describe("http config", () => {
	it("looks the country up and gives each policy a variable", async () => {
		const data = getHttpTemplateData([policy(), policy({ id: 4, mode: "block", countries: ["cn"] })]);
		const text = directives(await render("geoip_http.conf", data)).join("\n");

		assert.match(text, new RegExp(`geoip2 ${paths.database} \\{\nauto_reload 60m;\n\\$npm_geoip_country country iso_code;\n\\}`));
		// Addresses without a country always get in, in both modes: they are mostly private ranges
		assert.match(text, /map \$npm_geoip_country \$npm_geo_policy_3 \{\ndefault 1;\n"" 0;\nBE 0;\nNL 0;\n\}/);
		assert.match(text, /map \$npm_geoip_country \$npm_geo_policy_4 \{\ndefault 0;\n"" 0;\nCN 1;\n\}/);
	});
});

describe("policy include", () => {
	it("refuses with 403 but never the ACME challenge", async () => {
		const lines = directives(await render("geoip_policy.conf", getPolicyData(policy())));
		assert.deepEqual(lines, [
			"set $npm_geo_refused $npm_geo_policy_3;",
			'if ($request_uri ~ "^/\\.well-known/acme-challenge/") {',
			"set $npm_geo_refused 0;",
			"}",
			"if ($npm_geo_refused) {",
			"return 403;",
			"}",
		]);
	});
});

describe("proxy host config", () => {
	const host = (overrides = {}) => ({
		id: 9,
		enabled: true,
		domain_names: ["www.example.com"],
		forward_scheme: "http",
		forward_host: "10.0.0.1",
		forward_port: 80,
		certificate_id: 0,
		use_default_location: true,
		ipv6: true,
		...overrides,
	});

	it("is unchanged for a host without a policy", async () => {
		for (const geo_policy_id of [0, undefined, null]) {
			assert.doesNotMatch(await render("proxy_host.conf", host({ geo_policy_id })), /geoip|Geo Policy/);
		}
	});

	it("includes its policy, and survives the policy's file being gone", async () => {
		const text = await render("proxy_host.conf", host({ geo_policy_id: 3 }));
		// "[.]" makes it a pattern, which nginx doesn't mind matching nothing
		assert.match(text, /^\s*include \/data\/nginx\/geoip\/policy_3\[\.\]conf;$/m);
		assert.equal(text.match(/geoip/g).length, 1);
	});
});

describe("stream config of the passthrough hosts", () => {
	const hosts = [
		{ id: 1, domain_names: ["a.example.com", "*.a.example.com"], forwarding_host: "10.0.0.1", forwarding_port: 443 },
		{ id: 2, domain_names: ["b.example.com"], forwarding_host: "10.0.0.2", forwarding_port: 443 },
	];
	const geo = (byHost) => ({ policies: [policy(), policy({ id: 4, mode: "block", countries: ["CN"] })], byHost: new Map(byHost) });

	it("does not need the geoip2 module while no passthrough host has a policy", async () => {
		for (const state of [undefined, geo([]), geo([[99, 3]])]) {
			const data = getTemplateData(hosts, true, state);
			assert.equal(data.geo, null);
			const text = await render("sni_passthrough.conf", data);
			assert.doesNotMatch(text, /geoip2|npm_geo|npm-reject|npm_sni_route/);
			assert.match(text, /proxy_pass \$npm_sni_target;/);
		}
	});

	it("sends clients a host's policy refuses to be closed, and only for that host's names", async () => {
		const data = getTemplateData(hosts, true, geo([[1, 4]]));
		const text = directives(await render("sni_passthrough.conf", data)).join("\n");

		assert.match(text, /map \$npm_geoip_country \$npm_geo_policy_4 \{\ndefault 0;\n"" 0;\nCN 1;\n\}/);
		// Only policies in use by a passthrough host
		assert.doesNotMatch(text, /npm_geo_policy_3/);
		assert.match(
			text,
			/map \$ssl_preread_server_name \$npm_sni_refused \{\nhostnames;\ndefault 0;\na\.example\.com \$npm_geo_policy_4;\n\*\.a\.example\.com \$npm_geo_policy_4;\n\}/,
		);
		assert.match(text, new RegExp(`map \\$npm_sni_refused \\$npm_sni_route \\{\ndefault \\$npm_sni_target;\n1 unix:${paths.rejectSocket};\n\\}`));
		assert.match(text, /proxy_pass \$npm_sni_route;/);
		assert.doesNotMatch(text, /proxy_pass \$npm_sni_target;/);
		assert.match(text, new RegExp(`listen unix:${paths.rejectSocket} proxy_protocol;\nset_real_ip_from unix:;\nreturn "";`));
	});

	it("leaves a host open when its policy no longer exists", () => {
		const data = getTemplateData(hosts, true, geo([[1, 99]]));
		assert.equal(data.geo, null);
		assert.equal(data.hosts[0].geo_policy_id, 0);
	});
});

describe("loading the module", () => {
	it("loads both modules", () => {
		assert.equal(rootConfig(""), modules.map((module) => `load_module ${module};\n`).join(""));
		assert.equal(rootConfig(null), rootConfig(""));
	});

	it("skips what the user's own root_top.conf loads, which nginx would refuse twice", () => {
		const own = "# mine\nload_module /usr/lib/nginx/modules/ngx_http_geoip2_module.so;\n";
		assert.equal(rootConfig(own), `load_module ${modules[1]};\n`);
		assert.equal(rootConfig(modules.map((module) => `  load_module ${module};`).join("\n")), "");
		// Mentioned in a comment is not loaded
		assert.equal(rootConfig("# load_module /usr/lib/nginx/modules/ngx_http_geoip2_module.so;"), rootConfig(""));
	});
});

describe("database download", () => {
	it("tries this month's file, then last month's", () => {
		assert.deepEqual(databaseUrls(new Date("2026-12-13T12:00:00Z")), [
			"https://download.db-ip.com/free/dbip-country-lite-2026-12.mmdb.gz",
			"https://download.db-ip.com/free/dbip-country-lite-2026-11.mmdb.gz",
		]);
		assert.deepEqual(databaseUrls(new Date("2027-01-01T00:30:00Z")), [
			"https://download.db-ip.com/free/dbip-country-lite-2027-01.mmdb.gz",
			"https://download.db-ip.com/free/dbip-country-lite-2026-12.mmdb.gz",
		]);
	});
});
