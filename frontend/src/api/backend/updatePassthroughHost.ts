import * as api from "./base";
import type { PassthroughHost } from "./models";

export async function updatePassthroughHost(item: PassthroughHost): Promise<PassthroughHost> {
	// Remove readonly fields
	const { id, createdOn: _, modifiedOn: __, ...data } = item;

	return await api.put({
		url: `/nginx/passthrough-hosts/${id}`,
		data: data,
	});
}
