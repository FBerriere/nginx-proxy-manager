import { IconDotsVertical, IconEdit, IconTrash } from "@tabler/icons-react";
import { createColumnHelper, type SortingState, useTable } from "@tanstack/react-table";
import { useMemo, useState } from "react";
import type { GeoPolicy } from "src/api/backend";
import { EmptyData, GravatarFormatter, ValueWithDateFormatter } from "src/components";
import { type Features, features } from "src/components/Table/features";
import { TableLayout } from "src/components/Table/TableLayout";
import { intl, T } from "src/locale";
import { ADMIN } from "src/modules/Permissions";

interface Props {
	data: GeoPolicy[];
	isFiltered?: boolean;
	isFetching?: boolean;
	onEdit?: (id: number) => void;
	onDelete?: (id: number) => void;
	onNew?: () => void;
}
export default function Table({ data, isFetching, isFiltered, onEdit, onDelete, onNew }: Props) {
	const columnHelper = createColumnHelper<Features, GeoPolicy>();
	const columns = useMemo(
		() => [
			columnHelper.accessor((row: any) => row.owner, {
				id: "owner",
				enableSorting: false,
				cell: (info: any) => {
					const value = info.getValue();
					return <GravatarFormatter url={value ? value.avatar : ""} name={value ? value.name : ""} />;
				},
				meta: {
					className: "w-1",
				},
			}),
			columnHelper.accessor((row: any) => row, {
				id: "name",
				header: intl.formatMessage({ id: "column.name" }),
				sortFn: (a, b) => a.original.name.localeCompare(b.original.name),
				cell: (info: any) => {
					const value = info.getValue();
					return <ValueWithDateFormatter value={value.name} createdOn={value.createdOn} />;
				},
			}),
			columnHelper.accessor((row: any) => row, {
				id: "countries",
				enableSorting: false,
				header: intl.formatMessage({ id: "geo-policy.countries" }),
				cell: (info: any) => {
					const value = info.getValue();
					return (
						<>
							<div className="text-secondary small mb-1">
								<T id={`geo-policy.mode.${value.mode}`} />
							</div>
							{value.countries.map((code: string) => (
								<span key={code} className="badge badge-lg domain-name me-1">
									{code}
								</span>
							))}
						</>
					);
				},
			}),
			columnHelper.accessor((row: any) => row, {
				id: "hosts",
				header: intl.formatMessage({ id: "hosts" }),
				sortFn: (a, b) =>
					a.original.proxyHostIds.length +
					a.original.passthroughHostIds.length -
					(b.original.proxyHostIds.length + b.original.passthroughHostIds.length),
				cell: (info: any) => {
					const value = info.getValue();
					return value.proxyHostIds.length + value.passthroughHostIds.length;
				},
			}),
			columnHelper.display({
				id: "id",
				cell: (info: any) => {
					return (
						<span className="dropdown">
							<button
								type="button"
								className="btn dropdown-toggle btn-action btn-sm px-1"
								data-bs-boundary="viewport"
								data-bs-toggle="dropdown"
							>
								<IconDotsVertical />
							</button>
							<div className="dropdown-menu dropdown-menu-end">
								<span className="dropdown-header">
									<T
										id="object.actions-title"
										tData={{ object: "geo-policy" }}
										data={{ id: info.row.original.id }}
									/>
								</span>
								<a
									className="dropdown-item"
									href="#"
									onClick={(e) => {
										e.preventDefault();
										onEdit?.(info.row.original.id);
									}}
								>
									<IconEdit size={16} />
									<T id="action.edit" />
								</a>
								<div className="dropdown-divider" />
								<a
									className="dropdown-item"
									href="#"
									onClick={(e) => {
										e.preventDefault();
										onDelete?.(info.row.original.id);
									}}
								>
									<IconTrash size={16} />
									<T id="action.delete" />
								</a>
							</div>
						</span>
					);
				},
				meta: {
					className: "text-end w-1",
				},
			}),
		],
		[columnHelper, onEdit, onDelete],
	);

	const [sorting, setSorting] = useState<SortingState>([]);

	const tableInstance = useTable({
		features,
		columns,
		data,
		state: { sorting },
		onSortingChange: setSorting,
		meta: {
			isFetching,
		},
		enableSortingRemoval: false,
	});

	return (
		<TableLayout
			tableInstance={tableInstance}
			emptyState={
				<EmptyData
					object="geo-policy"
					objects="geo-policies"
					tableInstance={tableInstance}
					onNew={onNew}
					isFiltered={isFiltered}
					color="teal"
					permissionSection={ADMIN}
				/>
			}
		/>
	);
}
