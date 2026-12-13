import { migrate as logger } from "../logger.js";

const migrateName = "passthrough_host_certificate";

/**
 * Migrate
 *
 * @see http://knexjs.org/#Schema
 *
 * @param   {Object} knex
 * @returns {Promise}
 */
const up = (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);

	return knex.schema
		.alterTable("passthrough_host", (table) => {
			table.integer("certificate_id").notNull().unsigned().defaultTo(0);
			table.string("sync_token_hash").nullable();
			table.string("sync_pfx_password").nullable();
		})
		.then(() => {
			logger.info(`[${migrateName}] passthrough_host Table altered`);
		});
};

/**
 * Undo Migrate
 *
 * @param   {Object} knex
 * @returns {Promise}
 */
const down = (knex) => {
	logger.info(`[${migrateName}] Migrating Down...`);

	return knex.schema
		.alterTable("passthrough_host", (table) => {
			table.dropColumn("certificate_id");
			table.dropColumn("sync_token_hash");
			table.dropColumn("sync_pfx_password");
		})
		.then(() => {
			logger.info(`[${migrateName}] passthrough_host Table altered`);
		});
};

export { up, down };
