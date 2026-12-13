/**
 * Certificate sync: what a destination server needs to fetch a passthrough host's certificate,
 * and what an eavesdropper or a database dump is left with.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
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

const sha256 = (value) => crypto.createHash("sha256").update(value, "utf8").digest("hex");

describe("sync secret", () => {
	it("is 256 random bits", () => {
		const a = createSecret();
		assert.match(a, /^[0-9a-f]{64}$/);
		assert.notEqual(a, createSecret());
	});

	it("gives the token and the file password the documented way", () => {
		// The script on the destination server derives the same two values
		const secret = "0f2d6c0e7a9b4d1c8e3f5a6b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f809";
		const { token, pfxPassword } = deriveFromSecret(secret);
		assert.equal(token, sha256(`npm-sync-token:${secret}`));
		assert.equal(pfxPassword, sha256(`npm-sync-pfx:${secret}`));
	});

	it("keeps the three apart: secret, token on the wire, password of the file", () => {
		const secret = createSecret();
		const { token, pfxPassword } = deriveFromSecret(secret);
		const stored = hashToken(token);
		assert.equal(new Set([secret, token, pfxPassword, stored]).size, 4);
	});

	it("accepts the token and nothing else", () => {
		const secret = createSecret();
		const { token, pfxPassword } = deriveFromSecret(secret);
		const stored = hashToken(token);

		assert.equal(tokenMatches(token, stored), true);
		for (const wrong of [secret, pfxPassword, stored, `${token}0`, token.slice(1), token.toUpperCase(), "", null, undefined, 1]) {
			assert.equal(tokenMatches(wrong, stored), false, String(wrong));
		}
		// A host without a secret can't be fetched with an empty token
		for (const none of [null, undefined, ""]) {
			assert.equal(tokenMatches(token, none), false);
			assert.equal(tokenMatches("", none), false);
		}
	});
});

describe("thumbprints", () => {
	it("are compared the way Windows shows them", () => {
		const thumbprint = "A1B2C3D4E5F60718293A4B5C6D7E8F9001122334";
		assert.equal(normaliseThumbprint(thumbprint.toLowerCase()), thumbprint);
		assert.equal(normaliseThumbprint(thumbprint.match(/../g).join(":")), thumbprint);
		assert.equal(normaliseThumbprint(thumbprint.match(/../g).join(" ")), thumbprint);
		for (const not of ["", "abc", `${thumbprint}00`, "Z".repeat(40), null, undefined, 5]) {
			assert.equal(normaliseThumbprint(not), "");
		}
	});
});

describe("certificate files", () => {
	it("are where the host templates expect them", () => {
		assert.deepEqual(certificateFiles({ id: 7, provider: "letsencrypt" }), {
			cert: "/etc/letsencrypt/live/npm-7/fullchain.pem",
			key: "/etc/letsencrypt/live/npm-7/privkey.pem",
		});
		assert.deepEqual(certificateFiles({ id: 8, provider: "other" }), {
			cert: "/data/custom_ssl/npm-8/fullchain.pem",
			key: "/data/custom_ssl/npm-8/privkey.pem",
		});
	});
});

describe("PKCS#12 file", () => {
	let dir;
	let files;

	before(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "npm-sync-test-"));
		files = { cert: path.join(dir, "fullchain.pem"), key: path.join(dir, "privkey.pem") };
		execFileSync(
			"openssl",
			["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", files.key, "-out", files.cert, "-subj", "/CN=gateway.example.com", "-days", "2"],
			{ stdio: "ignore" },
		);
	});

	after(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	const build = (legacy, password) =>
		execFileSync("openssl", pkcs12Arguments(files, "npm-passthrough-host-1", legacy, "TEST_PFX_PASSWORD"), {
			env: { ...process.env, TEST_PFX_PASSWORD: password },
		});

	const open = (pfx, password, extra = []) =>
		execFileSync("openssl", ["pkcs12", "-passin", "env:TEST_PFX_PASSWORD", "-nodes", ...extra], {
			input: pfx,
			env: { ...process.env, TEST_PFX_PASSWORD: password },
			stdio: ["pipe", "pipe", "pipe"],
		}).toString();

	it("never has the password on the command line", () => {
		const args = pkcs12Arguments(files, "name", false, "SOME_ENV");
		assert.ok(args.includes("env:SOME_ENV"));
		assert.equal(args.some((arg) => arg.startsWith("pass:")), false);
	});

	it("holds the certificate and its key, and opens with the derived password only", () => {
		const { token, pfxPassword } = deriveFromSecret(createSecret());
		const pfx = build(false, pfxPassword);

		const contents = open(pfx, pfxPassword);
		assert.match(contents, /BEGIN CERTIFICATE/);
		assert.match(contents, /PRIVATE KEY/);
		assert.match(contents, /friendlyName: npm-passthrough-host-1/);
		assert.throws(() => open(pfx, token));
	});

	it("can be made for Windows versions that can't read AES-256 files", () => {
		const password = "test-password";
		const info = (pfx) => {
			try {
				return execFileSync("sh", ["-c", "openssl pkcs12 -passin env:TEST_PFX_PASSWORD -info -noout 2>&1"], {
					input: pfx,
					env: { ...process.env, TEST_PFX_PASSWORD: password },
				}).toString();
			} catch (err) {
				return String(err.stdout);
			}
		};
		assert.match(info(build(true, password)), /pbeWithSHA1And3-KeyTripleDES-CBC/);
		assert.doesNotMatch(info(build(false, password)), /pbeWithSHA1And3-KeyTripleDES-CBC/);
	});

	it("is described by the same thumbprint openssl and Windows show", () => {
		const { thumbprint, expires } = describeCertificate(fs.readFileSync(files.cert));
		const fromOpenssl = execFileSync("openssl", ["x509", "-in", files.cert, "-noout", "-fingerprint", "-sha1"])
			.toString()
			.split("=")[1]
			.trim()
			.replace(/:/g, "");
		assert.equal(thumbprint, fromOpenssl);
		assert.ok(new Date(expires) > new Date());
	});
});
