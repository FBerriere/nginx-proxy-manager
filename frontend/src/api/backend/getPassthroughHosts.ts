import * as api from "./base";
import type { PassthroughHost } from "./models";

export async function getPassthroughHosts(expand?: "owner"[], params = {}): Promise<PassthroughHost[]> {
	return await api.get({
		url: "/nginx/passthrough-hosts",
		params: {
			expand: expand?.join(","),
			...params,
		},
	});
}
