import { migrate as logger } from "../logger.js";

const migrateName = "passthrough_host";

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
		.createTable("passthrough_host", (table) => {
			table.increments().primary();
			table.dateTime("created_on").notNull();
			table.dateTime("modified_on").notNull();
			table.integer("owner_user_id").notNull().unsigned();
			table.integer("is_deleted").notNull().unsigned().defaultTo(0);
			table.json("domain_names").notNull();
			table.string("forwarding_host").notNull();
			table.integer("forwarding_port").notNull().unsigned();
			table.integer("enabled").notNull().unsigned().defaultTo(1);
			table.json("meta").notNull();
		})
		.then(() => {
			logger.info(`[${migrateName}] passthrough_host Table created`);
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

	return knex.schema.dropTable("passthrough_host").then(() => {
		logger.info(`[${migrateName}] passthrough_host Table dropped`);
	});
};

export { up, down };
