import * as api from "./base";
import type { HostExpansion } from "./expansions";
import type { PassthroughHost } from "./models";

export async function getPassthroughHosts(expand?: HostExpansion[], params = {}): Promise<PassthroughHost[]> {
	return await api.get({
		url: "/nginx/passthrough-hosts",
		params: {
			expand: expand?.join(","),
			...params,
		},
	});
}
