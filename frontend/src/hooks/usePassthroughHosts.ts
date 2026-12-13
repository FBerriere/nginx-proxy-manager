import { useQuery } from "@tanstack/react-query";
import { getPassthroughHosts, type PassthroughHost } from "src/api/backend";

const fetchPassthroughHosts = (expand?: "owner"[]) => {
	return getPassthroughHosts(expand);
};

const usePassthroughHosts = (expand?: "owner"[], options = {}) => {
	return useQuery<PassthroughHost[], Error>({
		queryKey: ["passthrough-hosts", { expand }],
		queryFn: () => fetchPassthroughHosts(expand),
		staleTime: 60 * 1000,
		...options,
	});
};

export { fetchPassthroughHosts, usePassthroughHosts };
