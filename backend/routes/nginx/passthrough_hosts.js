import express from "express";
import internalPassthroughHost from "../../internal/passthrough-host.js";
import jwtdecode from "../../lib/express/jwt-decode.js";
import apiValidator from "../../lib/validator/api.js";
import validator from "../../lib/validator/index.js";
import { debug, express as logger } from "../../logger.js";
import { getValidationSchema } from "../../schema/index.js";

const router = express.Router({
	caseSensitive: true,
	strict: true,
	mergeParams: true,
});

/**
 * /api/nginx/passthrough-hosts
 */
router
	.route("/")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode()) // preferred so it doesn't apply to nonexistent routes

	/**
	 * GET /api/nginx/passthrough-hosts
	 *
	 * Retrieve all passthrough hosts
	 */
	.get(async (req, res, next) => {
		try {
			const data = await validator(
				{
					additionalProperties: false,
					properties: {
						expand: {
							$ref: "common#/properties/expand",
						},
						query: {
							$ref: "common#/properties/query",
						},
					},
				},
				{
					expand: typeof req.query.expand === "string" ? req.query.expand.split(",") : null,
					query: typeof req.query.query === "string" ? req.query.query : null,
				},
			);
			const rows = await internalPassthroughHost.getAll(res.locals.access, data.expand, data.query);
			res.status(200).send(rows);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * POST /api/nginx/passthrough-hosts
	 *
	 * Create a new passthrough host
	 */
	.post(async (req, res, next) => {
		try {
			const payload = await apiValidator(getValidationSchema("/nginx/passthrough-hosts", "post"), req.body);
			const result = await internalPassthroughHost.create(res.locals.access, payload);
			res.status(201).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

/**
 * Specific passthrough host
 *
 * /api/nginx/passthrough-hosts/123
 */
router
	.route("/:host_id")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode()) // preferred so it doesn't apply to nonexistent routes

	/**
	 * GET /api/nginx/passthrough-hosts/123
	 *
	 * Retrieve a specific passthrough host
	 */
	.get(async (req, res, next) => {
		try {
			const data = await validator(
				{
					required: ["host_id"],
					additionalProperties: false,
					properties: {
						host_id: {
							$ref: "common#/properties/id",
						},
						expand: {
							$ref: "common#/properties/expand",
						},
					},
				},
				{
					host_id: req.params.host_id,
					expand: typeof req.query.expand === "string" ? req.query.expand.split(",") : null,
				},
			);
			const row = await internalPassthroughHost.get(res.locals.access, {
				id: Number.parseInt(data.host_id, 10),
				expand: data.expand,
			});
			res.status(200).send(row);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * PUT /api/nginx/passthrough-hosts/123
	 *
	 * Update an existing passthrough host
	 */
	.put(async (req, res, next) => {
		try {
			const payload = await apiValidator(getValidationSchema("/nginx/passthrough-hosts/{hostID}", "put"), req.body);
			payload.id = Number.parseInt(req.params.host_id, 10);
			const result = await internalPassthroughHost.update(res.locals.access, payload);
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * DELETE /api/nginx/passthrough-hosts/123
	 *
	 * Delete a passthrough host
	 */
	.delete(async (req, res, next) => {
		try {
			const result = await internalPassthroughHost.delete(res.locals.access, {
				id: Number.parseInt(req.params.host_id, 10),
			});
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

/**
 * Enable passthrough host
 *
 * /api/nginx/passthrough-hosts/123/enable
 */
router
	.route("/:host_id/enable")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * POST /api/nginx/passthrough-hosts/123/enable
	 */
	.post(async (req, res, next) => {
		try {
			const result = await internalPassthroughHost.enable(res.locals.access, {
				id: Number.parseInt(req.params.host_id, 10),
			});
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

/**
 * Disable passthrough host
 *
 * /api/nginx/passthrough-hosts/123/disable
 */
router
	.route("/:host_id/disable")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * POST /api/nginx/passthrough-hosts/123/disable
	 */
	.post(async (req, res, next) => {
		try {
			const result = await internalPassthroughHost.disable(res.locals.access, {
				id: Number.parseInt(req.params.host_id, 10),
			});
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

/**
 * Sync secret, for a backend to fetch this host's certificate with
 *
 * /api/nginx/passthrough-hosts/123/sync-secret
 */
router
	.route("/:host_id/sync-secret")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * POST /api/nginx/passthrough-hosts/123/sync-secret
	 *
	 * Make a new secret. It is only ever shown in this response.
	 */
	.post(async (req, res, next) => {
		try {
			const result = await internalPassthroughHost.createSyncSecret(res.locals.access, {
				id: Number.parseInt(req.params.host_id, 10),
			});
			res.status(201).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * DELETE /api/nginx/passthrough-hosts/123/sync-secret
	 */
	.delete(async (req, res, next) => {
		try {
			const result = await internalPassthroughHost.deleteSyncSecret(res.locals.access, {
				id: Number.parseInt(req.params.host_id, 10),
			});
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

/**
 * The host's certificate as a PKCS#12 file
 *
 * /api/nginx/passthrough-hosts/123/certificate
 *
 * Not for users: the backend of the host fetches it with the token derived from its sync
 * secret, in the X-Sync-Token header. No jwtdecode() here on purpose.
 */
router
	.route("/:host_id/certificate")
	.options((_, res) => {
		res.sendStatus(204);
	})

	/**
	 * GET /api/nginx/passthrough-hosts/123/certificate?have=<thumbprint>&legacy=1
	 *
	 * 304 when the certificate with that thumbprint is still the current one
	 */
	.get(async (req, res, next) => {
		try {
			const data = await validator(
				{
					required: ["host_id"],
					additionalProperties: false,
					properties: {
						host_id: {
							$ref: "common#/properties/id",
						},
						have: {
							type: ["string", "null"],
							maxLength: 100,
						},
						legacy: {
							type: "boolean",
						},
					},
				},
				{
					host_id: req.params.host_id,
					have: typeof req.query.have === "string" ? req.query.have : null,
					legacy: req.query.legacy === "1" || req.query.legacy === "true",
				},
			);
			const result = await internalPassthroughHost.getCertificateForSync({
				id: Number.parseInt(data.host_id, 10),
				token: req.get("X-Sync-Token"),
				have: data.have,
				legacy: data.legacy,
			});

			res.set("X-Certificate-Thumbprint", result.thumbprint);
			res.set("X-Certificate-Expires", result.expires);
			res.set("Cache-Control", "no-store");
			if (result.pfx === null) {
				res.status(304).end();
				return;
			}
			res.status(200).type("application/x-pkcs12").send(result.pfx);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

export default router;
