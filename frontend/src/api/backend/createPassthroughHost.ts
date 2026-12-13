import * as api from "./base";
import type { PassthroughHost } from "./models";

export async function createPassthroughHost(item: PassthroughHost): Promise<PassthroughHost> {
	return await api.post({
		url: "/nginx/passthrough-hosts",
		data: item,
	});
}
