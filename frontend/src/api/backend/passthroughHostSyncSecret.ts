import * as api from "./base";

export async function createPassthroughHostSyncSecret(id: number): Promise<{ secret: string }> {
	return await api.post({
		url: `/nginx/passthrough-hosts/${id}/sync-secret`,
	});
}

export async function deletePassthroughHostSyncSecret(id: number): Promise<boolean> {
	return await api.del({
		url: `/nginx/passthrough-hosts/${id}/sync-secret`,
	});
}
