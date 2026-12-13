import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createGeoPolicy,
	type GeoipDatabase,
	type GeoPolicy,
	getGeoipDatabase,
	getGeoPolicies,
	getGeoPolicy,
	updateGeoPolicy,
} from "src/api/backend";

const useGeoPolicies = (expand?: "owner"[], options = {}) => {
	return useQuery<GeoPolicy[], Error>({
		queryKey: ["geo-policies", { expand }],
		queryFn: () => getGeoPolicies(expand),
		staleTime: 60 * 1000,
		...options,
	});
};

const fetchGeoPolicy = (id: number | "new") => {
	if (id === "new") {
		return Promise.resolve({
			id: 0,
			createdOn: "",
			modifiedOn: "",
			ownerUserId: 0,
			name: "",
			mode: "allow",
			countries: [],
			proxyHostIds: [],
			passthroughHostIds: [],
			meta: {},
		} as GeoPolicy);
	}
	return getGeoPolicy(id, ["owner"]);
};

const useGeoPolicy = (id: number | "new", options = {}) => {
	return useQuery<GeoPolicy, Error>({
		queryKey: ["geo-policy", id],
		queryFn: () => fetchGeoPolicy(id),
		staleTime: 60 * 1000, // 1 minute
		...options,
	});
};

const useSetGeoPolicy = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (values: GeoPolicy) => (values.id ? updateGeoPolicy(values) : createGeoPolicy(values)),
		onSuccess: async ({ id }: GeoPolicy) => {
			queryClient.invalidateQueries({ queryKey: ["geo-policy", id] });
			queryClient.invalidateQueries({ queryKey: ["geo-policies"] });
			// The first policy downloads the database
			queryClient.invalidateQueries({ queryKey: ["geoip-database"] });
			queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
		},
	});
};

const useGeoipDatabase = (options = {}) => {
	return useQuery<GeoipDatabase, Error>({
		queryKey: ["geoip-database"],
		queryFn: () => getGeoipDatabase(),
		staleTime: 60 * 1000,
		...options,
	});
};

export { useGeoPolicies, useGeoPolicy, useSetGeoPolicy, useGeoipDatabase };
