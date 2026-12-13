import * as api from "./base";

export async function deletePassthroughHost(id: number): Promise<boolean> {
	return await api.del({
		url: `/nginx/passthrough-hosts/${id}`,
	});
}
