import { migrate as logger } from "../logger.js";

const migrateName = "geo_policy";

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
		.createTable("geo_policy", (table) => {
			table.increments().primary();
			table.dateTime("created_on").notNull();
			table.dateTime("modified_on").notNull();
			table.integer("owner_user_id").notNull().unsigned();
			table.integer("is_deleted").notNull().unsigned().defaultTo(0);
			table.string("name").notNull();
			table.string("mode").notNull();
			table.json("countries").notNull();
			table.json("meta").notNull();
		})
		.then(() => {
			logger.info(`[${migrateName}] geo_policy Table created`);

			return knex.schema.createTable("geo_policy_host", (table) => {
				table.increments().primary();
				table.integer("geo_policy_id").notNull().unsigned();
				table.string("host_type").notNull();
				table.integer("host_id").notNull().unsigned();
			});
		})
		.then(() => {
			logger.info(`[${migrateName}] geo_policy_host Table created`);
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
		.dropTable("geo_policy_host")
		.then(() => knex.schema.dropTable("geo_policy"))
		.then(() => {
			logger.info(`[${migrateName}] geo_policy Tables dropped`);
		});
};

export { up, down };
