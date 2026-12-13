import geoPolicyModel from "../models/geo_policy.js";
import geoPolicyHostModel from "../models/geo_policy_host.js";

export const HOST_TYPE_PROXY = "proxy_host";
export const HOST_TYPE_PASSTHROUGH = "passthrough_host";

/**
 * The geo policy a host's config has to include, if any. Read whenever a host config is
 * generated, so a policy keeps applying to a host whatever else about the host changes.
 *
 * @param   {String}  hostType
 * @param   {Number}  hostId
 * @returns {Promise<Number>}  0 for none
 */
export const geoPolicyIdFor = async (hostType, hostId) => {
	if (hostType !== HOST_TYPE_PROXY || !hostId) {
		return 0;
	}
	const link = await geoPolicyHostModel
		.query()
		.join("geo_policy", "geo_policy.id", "geo_policy_host.geo_policy_id")
		.where("geo_policy.is_deleted", 0)
		.andWhere("geo_policy_host.host_type", hostType)
		.andWhere("geo_policy_host.host_id", hostId)
		.select("geo_policy_host.geo_policy_id")
		.first();
	return link ? link.geo_policy_id : 0;
};

/**
 * @returns {Promise<{policies: Array, proxyHosts: Map, passthroughHosts: Map}>}  the maps are host id => policy id
 */
export const loadGeoState = async () => {
	const policies = await geoPolicyModel.query().where("is_deleted", 0).orderBy("id", "ASC");
	const ids = policies.map((policy) => policy.id);
	const links = ids.length ? await geoPolicyHostModel.query().whereIn("geo_policy_id", ids) : [];

	const proxyHosts = new Map();
	const passthroughHosts = new Map();
	for (const link of links) {
		(link.host_type === HOST_TYPE_PASSTHROUGH ? passthroughHosts : proxyHosts).set(link.host_id, link.geo_policy_id);
	}

	return { policies, proxyHosts, passthroughHosts };
};
