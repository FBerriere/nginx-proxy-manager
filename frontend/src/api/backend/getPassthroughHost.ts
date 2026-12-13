import * as api from "./base";
import type { PassthroughHost } from "./models";

export async function getPassthroughHost(id: number, expand?: "owner"[], params = {}): Promise<PassthroughHost> {
	return await api.get({
		url: `/nginx/passthrough-hosts/${id}`,
		params: {
			expand: expand?.join(","),
			...params,
		},
	});
}
