import { IconHelp, IconSearch } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import Alert from "react-bootstrap/Alert";
import { deleteGeoPolicy, updateGeoipDatabase } from "src/api/backend";
import { Button, LoadingPage } from "src/components";
import { useLocaleState } from "src/context";
import { useGeoipDatabase, useGeoPolicies } from "src/hooks";
import { formatDateTime, T } from "src/locale";
import { showDeleteConfirmModal, showGeoPolicyModal, showHelpModal } from "src/modals";
import { showError, showObjectSuccess } from "src/notifications";
import Table from "./Table";

// The country database the policies look addresses up in: how old it is, and a way to get the
// current one. It is downloaded by itself when the first policy is made, and monthly after.
const Database = () => {
	const queryClient = useQueryClient();
	const { locale } = useLocaleState();
	const { data } = useGeoipDatabase();
	const [busy, setBusy] = useState(false);

	const update = async () => {
		setBusy(true);
		try {
			await updateGeoipDatabase();
			queryClient.invalidateQueries({ queryKey: ["geoip-database"] });
		} catch (err: any) {
			showError(err?.message || "Unknown error");
		}
		setBusy(false);
	};

	return (
		<div className="card-footer d-flex flex-wrap align-items-center gap-2">
			<small className="text-secondary me-auto">
				{data?.exists ? (
					<T
						id="geo-policy.database.updated"
						data={{ date: data.modifiedOn ? formatDateTime(data.modifiedOn, locale) : "" }}
					/>
				) : (
					<T id="geo-policy.database.missing" />
				)}
				{" · "}
				<a href="https://db-ip.com" target="_blank" rel="noreferrer">
					IP Geolocation by DB-IP
				</a>
			</small>
			<Button size="sm" onClick={update} disabled={busy} isLoading={busy}>
				<T id="geo-policy.database.update" />
			</Button>
		</div>
	);
};

export default function TableWrapper() {
	const [search, setSearch] = useState("");
	const { isFetching, isLoading, isError, error, data } = useGeoPolicies(["owner"]);

	if (isLoading) {
		return <LoadingPage />;
	}

	if (isError) {
		return <Alert variant="danger">{error?.message || "Unknown error"}</Alert>;
	}

	const handleDelete = async (id: number) => {
		await deleteGeoPolicy(id);
		showObjectSuccess("geo-policy", "deleted");
	};

	let filtered = null;
	if (search && data) {
		filtered = data?.filter((item) => {
			return (
				item.name.toLowerCase().includes(search) ||
				item.countries.some((code: string) => code.toLowerCase() === search)
			);
		});
	} else if (search !== "") {
		// this can happen if someone deletes the last item while searching
		setSearch("");
	}

	return (
		<div className="card mt-4">
			<div className="card-status-top bg-teal" />
			<div className="card-table">
				<div className="card-header">
					<div className="row w-full">
						<div className="col">
							<h2 className="mt-1 mb-0">
								<T id="geo-policies" />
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
								<Button size="sm" onClick={() => showHelpModal("GeoPolicies", "teal")}>
									<IconHelp size={20} />
								</Button>
								{data?.length ? (
									<Button size="sm" className="btn-teal" onClick={() => showGeoPolicyModal("new")}>
										<T id="object.add" tData={{ object: "geo-policy" }} />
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
					onEdit={(id: number) => showGeoPolicyModal(id)}
					onDelete={(id: number) =>
						showDeleteConfirmModal({
							title: <T id="object.delete" tData={{ object: "geo-policy" }} />,
							onConfirm: () => handleDelete(id),
							invalidations: [["geo-policies"], ["geo-policy", id]],
							children: <T id="object.delete.content" tData={{ object: "geo-policy" }} />,
						})
					}
					onNew={() => showGeoPolicyModal("new")}
				/>
			</div>
			<Database />
		</div>
	);
}
