import express from "express";
import internalGeoPolicy from "../../internal/geo-policy.js";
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
 * /api/nginx/geo-policies
 */
router
	.route("/")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * GET /api/nginx/geo-policies
	 *
	 * Retrieve all geo policies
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
					},
				},
				{
					expand: typeof req.query.expand === "string" ? req.query.expand.split(",") : null,
				},
			);
			const rows = await internalGeoPolicy.getAll(res.locals.access, data.expand);
			res.status(200).send(rows);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * POST /api/nginx/geo-policies
	 *
	 * Create a new geo policy
	 */
	.post(async (req, res, next) => {
		try {
			const payload = await apiValidator(getValidationSchema("/nginx/geo-policies", "post"), req.body);
			const result = await internalGeoPolicy.create(res.locals.access, payload);
			res.status(201).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

/**
 * The country database the policies look addresses up in
 *
 * /api/nginx/geo-policies/database
 */
router
	.route("/database")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * GET /api/nginx/geo-policies/database
	 */
	.get(async (req, res, next) => {
		try {
			const result = await internalGeoPolicy.getDatabase(res.locals.access);
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * POST /api/nginx/geo-policies/database
	 *
	 * Download the current database
	 */
	.post(async (req, res, next) => {
		try {
			const result = await internalGeoPolicy.updateDatabase(res.locals.access);
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

/**
 * Specific geo policy
 *
 * /api/nginx/geo-policies/123
 */
router
	.route("/:policy_id")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * GET /api/nginx/geo-policies/123
	 *
	 * Retrieve a specific geo policy
	 */
	.get(async (req, res, next) => {
		try {
			const data = await validator(
				{
					required: ["policy_id"],
					additionalProperties: false,
					properties: {
						policy_id: {
							$ref: "common#/properties/id",
						},
						expand: {
							$ref: "common#/properties/expand",
						},
					},
				},
				{
					policy_id: req.params.policy_id,
					expand: typeof req.query.expand === "string" ? req.query.expand.split(",") : null,
				},
			);
			const row = await internalGeoPolicy.get(res.locals.access, {
				id: Number.parseInt(data.policy_id, 10),
				expand: data.expand,
			});
			res.status(200).send(row);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * PUT /api/nginx/geo-policies/123
	 *
	 * Update an existing geo policy
	 */
	.put(async (req, res, next) => {
		try {
			const payload = await apiValidator(getValidationSchema("/nginx/geo-policies/{policyID}", "put"), req.body);
			payload.id = Number.parseInt(req.params.policy_id, 10);
			const result = await internalGeoPolicy.update(res.locals.access, payload);
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * DELETE /api/nginx/geo-policies/123
	 *
	 * Delete a geo policy
	 */
	.delete(async (req, res, next) => {
		try {
			const result = await internalGeoPolicy.delete(res.locals.access, {
				id: Number.parseInt(req.params.policy_id, 10),
			});
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

export default router;
