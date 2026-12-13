import * as api from "./base";
import type { GeoipDatabase, GeoPolicy } from "./models";

export async function getGeoPolicies(expand?: "owner"[], params = {}): Promise<GeoPolicy[]> {
	return await api.get({
		url: "/nginx/geo-policies",
		params: {
			expand: expand?.join(","),
			...params,
		},
	});
}

export async function getGeoPolicy(id: number, expand?: "owner"[], params = {}): Promise<GeoPolicy> {
	return await api.get({
		url: `/nginx/geo-policies/${id}`,
		params: {
			expand: expand?.join(","),
			...params,
		},
	});
}

export async function createGeoPolicy(item: GeoPolicy): Promise<GeoPolicy> {
	return await api.post({
		url: "/nginx/geo-policies",
		data: item,
	});
}

export async function updateGeoPolicy(item: GeoPolicy): Promise<GeoPolicy> {
	// Remove readonly fields
	const { id, createdOn: _, modifiedOn: __, ...data } = item;

	return await api.put({
		url: `/nginx/geo-policies/${id}`,
		data: data,
	});
}

export async function deleteGeoPolicy(id: number): Promise<boolean> {
	return await api.del({
		url: `/nginx/geo-policies/${id}`,
	});
}

export async function getGeoipDatabase(): Promise<GeoipDatabase> {
	return await api.get({
		url: "/nginx/geo-policies/database",
	});
}

export async function updateGeoipDatabase(): Promise<GeoipDatabase> {
	return await api.post({
		url: "/nginx/geo-policies/database",
	});
}
