// Objection Docs:
// http://vincit.github.io/objection.js/

import { Model } from "objection";
import db from "../db.js";
import { convertBoolFieldsToInt, convertIntFieldsToBool } from "../lib/helpers.js";
import GeoPolicyHost from "./geo_policy_host.js";
import now from "./now_helper.js";
import User from "./user.js";

Model.knex(db());

const boolFields = ["is_deleted"];

class GeoPolicy extends Model {
	$beforeInsert() {
		this.created_on = now();
		this.modified_on = now();

		// Default for countries
		if (typeof this.countries === "undefined") {
			this.countries = [];
		}

		// Default for meta
		if (typeof this.meta === "undefined") {
			this.meta = {};
		}
	}

	$beforeUpdate() {
		this.modified_on = now();
	}

	$parseDatabaseJson(json) {
		const thisJson = super.$parseDatabaseJson(json);
		return convertIntFieldsToBool(thisJson, boolFields);
	}

	$formatDatabaseJson(json) {
		const thisJson = convertBoolFieldsToInt(json, boolFields);
		return super.$formatDatabaseJson(thisJson);
	}

	static get name() {
		return "GeoPolicy";
	}

	static get tableName() {
		return "geo_policy";
	}

	static get jsonAttributes() {
		return ["countries", "meta"];
	}

	static get defaultAllowGraph() {
		return "[owner]";
	}

	static get relationMappings() {
		return {
			owner: {
				relation: Model.HasOneRelation,
				modelClass: User,
				join: {
					from: "geo_policy.owner_user_id",
					to: "user.id",
				},
				modify: (qb) => {
					qb.where("user.is_deleted", 0);
				},
			},
			hosts: {
				relation: Model.HasManyRelation,
				modelClass: GeoPolicyHost,
				join: {
					from: "geo_policy.id",
					to: "geo_policy_host.geo_policy_id",
				},
			},
		};
	}
}

export default GeoPolicy;
