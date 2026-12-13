import { IconHelp, IconSearch } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import Alert from "react-bootstrap/Alert";
import { deletePassthroughHost, togglePassthroughHost } from "src/api/backend";
import { Button, LoadingPage } from "src/components";
import { usePassthroughHosts } from "src/hooks";
import { T } from "src/locale";
import { showDeleteConfirmModal, showHelpModal, showPassthroughHostModal } from "src/modals";
import { showObjectSuccess } from "src/notifications";
import Table from "./Table";

export default function TableWrapper() {
	const queryClient = useQueryClient();
	const [search, setSearch] = useState("");
	const { isFetching, isLoading, isError, error, data } = usePassthroughHosts(["owner", "certificate"]);

	if (isLoading) {
		return <LoadingPage />;
	}

	if (isError) {
		return <Alert variant="danger">{error?.message || "Unknown error"}</Alert>;
	}

	const handleDelete = async (id: number) => {
		await deletePassthroughHost(id);
		showObjectSuccess("passthrough-host", "deleted");
	};

	const handleDisableToggle = async (id: number, enabled: boolean) => {
		await togglePassthroughHost(id, enabled);
		queryClient.invalidateQueries({ queryKey: ["passthrough-hosts"] });
		queryClient.invalidateQueries({ queryKey: ["passthrough-host", id] });
		showObjectSuccess("passthrough-host", enabled ? "enabled" : "disabled");
	};

	let filtered = null;
	if (search && data) {
		filtered = data?.filter((item) => {
			return (
				item.domainNames.some((domain: string) => domain.toLowerCase().includes(search)) ||
				item.forwardingHost.toLowerCase().includes(search) ||
				`${item.forwardingPort}`.includes(search)
			);
		});
	} else if (search !== "") {
		// this can happen if someone deletes the last item while searching
		setSearch("");
	}

	return (
		<div className="card mt-4">
			<div className="card-status-top bg-purple" />
			<div className="card-table">
				<div className="card-header">
					<div className="row w-full">
						<div className="col">
							<h2 className="mt-1 mb-0">
								<T id="passthrough-hosts" />
							</h2>
						</div>
						<div className="col-md-auto col-sm-12">
							<div className="ms-auto d-flex flex-wrap btn-list">
								{data?.length ? (
									<div className="input-group input-group-flat w-auto">
										<span className="input-group-text input-group-text-sm">
											<IconSearch size={16} />
										</span>
										<input
											id="advanced-table-search"
											type="text"
											className="form-control form-control-sm"
											autoComplete="off"
											onChange={(e: any) => setSearch(e.target.value.toLowerCase().trim())}
										/>
									</div>
								) : null}
								<Button size="sm" onClick={() => showHelpModal("PassthroughHosts", "purple")}>
									<IconHelp size={20} />
								</Button>
								{data?.length ? (
									<Button
										size="sm"
										className="btn-purple"
										onClick={() => showPassthroughHostModal("new")}
									>
										<T id="object.add" tData={{ object: "passthrough-host" }} />
									</Button>
								) : null}
							</div>
						</div>
					</div>
				</div>
				<Table
					data={filtered ?? data ?? []}
					isFetching={isFetching}
					isFiltered={!!filtered}
					onEdit={(id: number) => showPassthroughHostModal(id)}
					onDelete={(id: number) =>
						showDeleteConfirmModal({
							title: <T id="object.delete" tData={{ object: "passthrough-host" }} />,
							onConfirm: () => handleDelete(id),
							invalidations: [["passthrough-hosts"], ["passthrough-host", id]],
							children: <T id="object.delete.content" tData={{ object: "passthrough-host" }} />,
						})
					}
					onDisableToggle={handleDisableToggle}
					onNew={() => showPassthroughHostModal("new")}
				/>
			</div>
		</div>
	);
}
