/**
 * SNI passthrough: what ends up in nginx config for passthrough hosts, and that hosts keep
 * listening on port 443 exactly as before for everyone who has none.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
	defaultListenConfig,
	getTemplateData,
	isLoopToSelf,
	isValidServerName,
	normaliseServerNames,
	paths,
} from "../lib/sni-passthrough.js";
import utils from "../lib/utils.js";

const TEMPLATES = new URL("../templates/", import.meta.url);

const render = (template, data) =>
	utils.getRenderEngine().parseAndRender(fs.readFileSync(new URL(template, TEMPLATES), "utf8"), data);

// Directives of the rendered config, without comments and indentation
const directives = (text) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith("#"));

const host = (overrides = {}) => ({
	id: 1,
	domain_names: ["gateway.example.com"],
	forwarding_host: "192.168.1.10",
	forwarding_port: 443,
	...overrides,
});

describe("passthrough host domain names", () => {
	it("accepts host names and a leading wildcard", () => {
		for (const name of ["gateway.example.com", "a.b.c.example.co.uk", "*.example.com", "xn--bcher-kva.example"]) {
			assert.equal(isValidServerName(name), true, name);
		}
	});

	it("refuses anything that means something else as an nginx map key", () => {
		const refused = [
			"default",
			"include",
			"hostnames",
			"volatile",
			"~^.*$",
			"~*example.com",
			"example.com;",
			"example.com unix:/tmp/evil.sock",
			"example.com}",
			'"example.com"',
			"exa mple.com",
			"example.*",
			"*",
			"*.com*",
			"a*.example.com",
			".example.com",
			"example..com",
			"-example.com",
			"example.com\n",
			"$host.example.com",
			"",
			"localhost",
			null,
			42,
		];
		for (const name of refused) {
			assert.equal(isValidServerName(name), false, JSON.stringify(name));
		}
	});

	it("compares names without case or duplicates", () => {
		assert.deepEqual(normaliseServerNames(["Gateway.Example.com", " gateway.example.com ", "b.example.com"]), [
			"gateway.example.com",
			"b.example.com",
		]);
	});
});

describe("passthrough host destination", () => {
	it("refuses this server's own port 443, which would loop", () => {
		for (const h of ["127.0.0.1", "127.1.2.3", "localhost", "LOCALHOST", "::1", "0.0.0.0", "::"]) {
			assert.equal(isLoopToSelf(h, 443), true, h);
			assert.equal(isLoopToSelf(h, "443"), true, h);
			assert.equal(isLoopToSelf(h, 8443), false, h);
		}
		assert.equal(isLoopToSelf("192.168.1.10", 443), false);
	});

	it("refuses values that could add nginx directives, whatever the API let in", () => {
		const refused = [
			"192.168.1.10; proxy_pass unix:/run/nginx/npm-https.sock",
			"192.168.1.10 backup",
			"example.com}",
			"$ssl_preread_server_name",
			"unix:/run/nginx/npm-https.sock",
			"example.com#",
			"",
		];
		for (const forwarding_host of refused) {
			assert.throws(() => getTemplateData([host({ forwarding_host })], true), /not allowed/, forwarding_host);
		}
		for (const forwarding_port of [0, 65536, "443; listen 81", null]) {
			assert.throws(() => getTemplateData([host({ forwarding_port })], true), /invalid forwarding port/);
		}
		assert.throws(() => getTemplateData([host({ domain_names: ["default"] })], true), /not allowed/);
		assert.throws(() => getTemplateData([host({ domain_names: [] })], true), /no domain names/);
		assert.throws(() => getTemplateData([host({ id: "1; }" })], true), /invalid id/);
	});

	it("refuses the same name on two hosts", () => {
		assert.throws(
			() => getTemplateData([host(), host({ id: 2, domain_names: ["Gateway.example.com"] })], true),
			/already used by Passthrough Host #1/,
		);
	});
});

describe("stream config", () => {
	it("routes each name to its own backend and everything else to the HTTPS hosts", async () => {
		const data = getTemplateData(
			[
				host({ domain_names: ["Gateway.example.com", "*.rds.example.com"] }),
				host({ id: 7, domain_names: ["other.example.com"], forwarding_host: "fd00::10", forwarding_port: "8443" }),
			],
			true,
		);
		const lines = directives(await render("sni_passthrough.conf", data));

		for (const expected of [
			`default unix:${paths.httpsSocket};`,
			`gateway.example.com unix:${paths.passthroughSocket};`,
			`*.rds.example.com unix:${paths.passthroughSocket};`,
			`other.example.com unix:${paths.passthroughSocket};`,
			"gateway.example.com npm_passthrough_1;",
			"*.rds.example.com npm_passthrough_1;",
			"other.example.com npm_passthrough_7;",
			"server 192.168.1.10:443;",
			// brackets, or nginx reads the port as part of the address
			"server [fd00::10]:8443;",
			"listen 443;",
			"listen [::]:443;",
			`listen unix:${paths.passthroughSocket} proxy_protocol;`,
		]) {
			assert.ok(lines.includes(expected), `missing: ${expected}`);
		}

		// The PROXY protocol header goes to the HTTPS hosts only, never to a backend
		const text = lines.join("\n");
		assert.equal(text.match(/proxy_protocol on;/g).length, 1);
		assert.match(text, /listen 443;\nlisten \[::\]:443;\nssl_preread on;\nproxy_protocol on;\nproxy_pass \$npm_sni_target;/);
		assert.match(text, /set_real_ip_from unix:;\nssl_preread on;\nproxy_pass \$npm_sni_backend;/);
	});

	it("leaves the IPv6 listener commented out for 50-ipv6.sh when IPv6 is disabled", async () => {
		const text = await render("sni_passthrough.conf", getTemplateData([host()], false));
		assert.match(text, /^\s*#listen \[::\]:443;$/m);
		assert.doesNotMatch(text, /^\s*listen \[::\]:443;$/m);
	});
});

describe("HTTPS listen directives of a host", () => {
	const hostData = (overrides = {}) => ({
		domain_names: ["www.example.com"],
		certificate: { provider: "letsencrypt" },
		certificate_id: 1,
		http2_support: true,
		ipv6: true,
		...overrides,
	});

	it("are unchanged while the passthrough is not active", async () => {
		for (const sni_passthrough of [false, undefined]) {
			const lines = directives(await render("_listen.conf", hostData({ sni_passthrough })));
			assert.deepEqual(lines, [
				"listen 80;",
				"listen [::]:80;",
				"listen 443 ssl;",
				"listen [::]:443 ssl;",
				"server_name www.example.com;",
				"http2 on;",
			]);
		}
	});

	it("move to the socket, with the client address from the PROXY protocol, while it is", async () => {
		for (const ipv6 of [true, false]) {
			const text = await render("_listen.conf", hostData({ sni_passthrough: true, ipv6 }));
			const lines = directives(text);
			assert.ok(lines.includes(`listen unix:${paths.httpsSocket} ssl proxy_protocol;`));
			assert.ok(lines.includes("set_real_ip_from unix:;"));
			assert.ok(lines.includes("real_ip_header proxy_protocol;"));
			assert.ok(lines.includes("listen 80;"));
			// Port 443 belongs to the stream module now, a second listener would stop nginx loading.
			// Not even commented out: 50-ipv6.sh would uncomment "#listen [::]:443" on the next start.
			assert.doesNotMatch(text, /listen[^;\n]*443/);
		}
	});

	it("are left out entirely for a host without a certificate", async () => {
		for (const sni_passthrough of [true, false]) {
			const lines = directives(await render("_listen.conf", hostData({ certificate: null, sni_passthrough })));
			assert.deepEqual(lines, ["listen 80;", "listen [::]:80;", "server_name www.example.com;", "http2 on;"]);
		}
	});
});

describe("HTTPS listen directives of the default server", () => {
	it("match the hosts", () => {
		assert.equal(defaultListenConfig(false, true), "listen 443 ssl;\nlisten [::]:443 ssl;\n");
		assert.equal(defaultListenConfig(false, false), "listen 443 ssl;\n#listen [::]:443 ssl;\n");
		assert.equal(defaultListenConfig(true, true), `listen unix:${paths.httpsSocket} ssl proxy_protocol;\n`);
		assert.equal(defaultListenConfig(true, false), `listen unix:${paths.httpsSocket} ssl proxy_protocol;\n`);
	});

	it("ship in the image as plain port 443", () => {
		const shipped = fs.readFileSync(
			new URL("../../docker/rootfs/etc/nginx/conf.d/include/listen-https-default.conf", import.meta.url),
			"utf8",
		);
		assert.equal(shipped, defaultListenConfig(false, true));
	});
});
