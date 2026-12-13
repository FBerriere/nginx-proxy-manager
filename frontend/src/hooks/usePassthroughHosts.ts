import { useQuery } from "@tanstack/react-query";
import { getPassthroughHosts, type HostExpansion, type PassthroughHost } from "src/api/backend";

const fetchPassthroughHosts = (expand?: HostExpansion[]) => {
	return getPassthroughHosts(expand);
};

const usePassthroughHosts = (expand?: HostExpansion[], options = {}) => {
	return useQuery<PassthroughHost[], Error>({
		queryKey: ["passthrough-hosts", { expand }],
		queryFn: () => fetchPassthroughHosts(expand),
		staleTime: 60 * 1000,
		...options,
	});
};

export { fetchPassthroughHosts, usePassthroughHosts };
