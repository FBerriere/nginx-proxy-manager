import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createPassthroughHost,
	getPassthroughHost,
	type PassthroughHost,
	updatePassthroughHost,
} from "src/api/backend";

const fetchPassthroughHost = (id: number | "new") => {
	if (id === "new") {
		return Promise.resolve({
			id: 0,
			createdOn: "",
			modifiedOn: "",
			ownerUserId: 0,
			domainNames: [],
			forwardingHost: "",
			forwardingPort: 443,
			certificateId: 0,
			meta: {},
			enabled: true,
		} as PassthroughHost);
	}
	return getPassthroughHost(id, ["owner", "certificate"]);
};

const usePassthroughHost = (id: number | "new", options = {}) => {
	return useQuery<PassthroughHost, Error>({
		queryKey: ["passthrough-host", id],
		queryFn: () => fetchPassthroughHost(id),
		staleTime: 60 * 1000, // 1 minute
		...options,
	});
};

const useSetPassthroughHost = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (values: PassthroughHost) =>
			values.id ? updatePassthroughHost(values) : createPassthroughHost(values),
		onMutate: (values: PassthroughHost) => {
			if (!values.id) {
				return;
			}
			const previousObject = queryClient.getQueryData(["passthrough-host", values.id]);
			queryClient.setQueryData(["passthrough-host", values.id], (old: PassthroughHost) => ({
				...old,
				...values,
			}));
			return () => queryClient.setQueryData(["passthrough-host", values.id], previousObject);
		},
		onError: (_, __, rollback: any) => rollback(),
		onSuccess: async ({ id }: PassthroughHost) => {
			queryClient.invalidateQueries({ queryKey: ["passthrough-host", id] });
			queryClient.invalidateQueries({ queryKey: ["passthrough-hosts"] });
			queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
		},
	});
};

export { usePassthroughHost, useSetPassthroughHost };
