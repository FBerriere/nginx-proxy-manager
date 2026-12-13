import crypto from "node:crypto";

/**
 * A passthrough host's backend does its own TLS, so the certificate this server requests and
 * renews for it has to get onto that backend somehow. The backend fetches it: a scheduled task
 * there asks for the certificate as a PKCS#12 file whenever it has changed.
 *
 * The task gets one secret. Two things are derived from it:
 * - the token it sends, which proves it may have the certificate
 * - the password of the PKCS#12 file, which is never sent
 * so someone who can read the traffic (the admin interface is plain http unless it was put
 * behind a proxy host) sees the token and an encrypted file, but not what opens the file.
 */

const sha256 = (value) => crypto.createHash("sha256").update(value, "utf8").digest("hex");

/**
 * @returns {String}  64 hex characters
 */
export const createSecret = () => crypto.randomBytes(32).toString("hex");

/**
 * @param   {String}  secret
 * @returns {{token: String, pfxPassword: String}}
 */
export const deriveFromSecret = (secret) => ({
	token: sha256(`npm-sync-token:${secret}`),
	pfxPassword: sha256(`npm-sync-pfx:${secret}`),
});

/**
 * What is stored for a token. Not the token itself, so the database alone doesn't let anyone
 * fetch a certificate.
 *
 * @param   {String}  token
 * @returns {String}
 */
export const hashToken = (token) => sha256(`npm-sync-stored:${token}`);

/**
 * @param   {String}  token      as sent by the client
 * @param   {String}  storedHash
 * @returns {Boolean}
 */
export const tokenMatches = (token, storedHash) => {
	if (typeof token !== "string" || typeof storedHash !== "string" || !token || !storedHash) {
		return false;
	}
	const a = Buffer.from(hashToken(token), "utf8");
	const b = Buffer.from(storedHash, "utf8");
	return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * The thumbprint Windows shows for a certificate: SHA-1 of the certificate, upper case hex
 *
 * @param   {String|Buffer}  pem  the first certificate in it is used
 * @returns {{thumbprint: String, expires: String}}
 */
export const describeCertificate = (pem) => {
	const x509 = new crypto.X509Certificate(pem);
	return {
		thumbprint: x509.fingerprint.replace(/:/g, "").toUpperCase(),
		expires: new Date(x509.validTo).toISOString(),
	};
};

/**
 * @param   {String}  value
 * @returns {String}  upper case hex without separators, "" when it isn't a thumbprint
 */
export const normaliseThumbprint = (value) => {
	if (typeof value !== "string") {
		return "";
	}
	const hex = value.replace(/[\s:]/g, "").toUpperCase();
	return /^[0-9A-F]{40}$/.test(hex) ? hex : "";
};

/**
 * @param   {Object}  certificate  row
 * @returns {{cert: String, key: String}}
 */
export const certificateFiles = (certificate) => {
	const dir =
		certificate.provider === "letsencrypt"
			? `/etc/letsencrypt/live/npm-${certificate.id}`
			: `/data/custom_ssl/npm-${certificate.id}`;
	return { cert: `${dir}/fullchain.pem`, key: `${dir}/privkey.pem` };
};

/**
 * Arguments for "openssl pkcs12". The password comes from the environment, not the command
 * line, where every process on the machine could read it.
 *
 * @param   {{cert: String, key: String}}  files
 * @param   {String}   name     friendly name shown in the Windows certificate store
 * @param   {Boolean}  legacy   3DES and SHA-1, for Windows Server 2016 and older, which can't
 *                              open the AES-256 files openssl makes by default
 * @param   {String}   passwordEnv
 * @returns {Array}
 */
export const pkcs12Arguments = (files, name, legacy, passwordEnv) => {
	const args = ["pkcs12", "-export", "-inkey", files.key, "-in", files.cert, "-name", name, "-passout", `env:${passwordEnv}`];
	if (legacy) {
		args.push("-certpbe", "PBE-SHA1-3DES", "-keypbe", "PBE-SHA1-3DES", "-macalg", "sha1");
	}
	return args;
};
