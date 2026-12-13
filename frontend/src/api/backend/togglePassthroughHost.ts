import * as api from "./base";

export async function togglePassthroughHost(id: number, enabled: boolean): Promise<boolean> {
	return await api.post({
		url: `/nginx/passthrough-hosts/${id}/${enabled ? "enable" : "disable"}`,
	});
}
