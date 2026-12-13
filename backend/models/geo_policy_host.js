// Objection Docs:
// http://vincit.github.io/objection.js/

import { Model } from "objection";
import db from "../db.js";

Model.knex(db());

// Which host a geo policy applies to. A host has at most one.
class GeoPolicyHost extends Model {
	static get name() {
		return "GeoPolicyHost";
	}

	static get tableName() {
		return "geo_policy_host";
	}
}

export default GeoPolicyHost;
