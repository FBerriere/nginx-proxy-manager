import EasyModal, { type InnerModalProps } from "ez-modal-react";
import { Field, Form } from "formik";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Alert } from "react-bootstrap";
import Modal from "react-bootstrap/Modal";
import {
	createPassthroughHostSyncSecret,
	deletePassthroughHostSyncSecret,
	type PassthroughHost,
} from "src/api/backend";
import { Button, DomainNamesField, Loading, SSLCertificateField } from "src/components";
import { FormModal } from "src/components/Form";
import { usePassthroughHost, useSetPassthroughHost } from "src/hooks";
import { intl, T } from "src/locale";
import { validateNumber, validateString } from "src/modules/Validations";
import { showError, showObjectSuccess } from "src/notifications";

const showPassthroughHostModal = (id: number | "new") => {
	EasyModal.show(PassthroughHostModal, { id });
};

// The secret a destination server needs to fetch this host's certificate. It can be made and
// taken away here, and is only ever shown right after it was made.
const SyncSecret = ({ host }: { host: PassthroughHost }) => {
	const queryClient = useQueryClient();
	const [enabled, setEnabled] = useState(!!host.syncEnabled);
	const [secret, setSecret] = useState("");
	const [busy, setBusy] = useState(false);
	const [errorMsg, setErrorMsg] = useState("");

	if (!host.id || !host.certificateId) {
		return (
			<small className="text-secondary">
				<T id="passthrough-host.sync.save-first" />
			</small>
		);
	}

	const run = async (fn: () => Promise<void>) => {
		setBusy(true);
		setErrorMsg("");
		try {
			await fn();
			queryClient.invalidateQueries({ queryKey: ["passthrough-host", host.id] });
			queryClient.invalidateQueries({ queryKey: ["passthrough-hosts"] });
		} catch (err: any) {
			setErrorMsg(err?.message || "Unknown error");
		}
		setBusy(false);
	};

	const generate = () =>
		run(async () => {
			const result = await createPassthroughHostSyncSecret(host.id);
			setSecret(result.secret);
			setEnabled(true);
		});

	const revoke = () =>
		run(async () => {
			await deletePassthroughHostSyncSecret(host.id);
			setSecret("");
			setEnabled(false);
		});

	const command = `powershell -ExecutionPolicy Bypass -File .\\Sync-RDGatewayCertificate.ps1 -Url ${window.location.origin} -HostId ${host.id} -Secret ${secret} -Install`;

	return (
		<>
			<Alert variant="danger" show={!!errorMsg}>
				{errorMsg}
			</Alert>
			<p className="text-secondary">
				<T id={enabled ? "passthrough-host.sync.status-on" : "passthrough-host.sync.status-off"} />
			</p>
			{secret ? (
				<div className="mb-3">
					<textarea
						className="form-control font-monospace"
						rows={4}
						readOnly
						value={command}
						onFocus={(e) => e.target.select()}
					/>
					<small className="text-info">
						<T id="passthrough-host.sync.help" />
					</small>
				</div>
			) : null}
			<div className="btn-list">
				<Button size="sm" onClick={generate} disabled={busy} isLoading={busy}>
					<T id="passthrough-host.sync.generate" />
				</Button>
				{enabled ? (
					<Button size="sm" onClick={revoke} disabled={busy}>
						<T id="passthrough-host.sync.revoke" />
					</Button>
				) : null}
				<a className="btn btn-sm" href="/scripts/Sync-RDGatewayCertificate.ps1" download>
					<T id="passthrough-host.sync.script" />
				</a>
			</div>
		</>
	);
};

interface Props extends InnerModalProps {
	id: number | "new";
}
const PassthroughHostModal = EasyModal.create(({ id, visible, remove }: Props) => {
	const { data, isLoading, error } = usePassthroughHost(id);
	const { mutate: setPassthroughHost } = useSetPassthroughHost();
	const [errorMsg, setErrorMsg] = useState<ReactNode | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const onSubmit = async (values: any, { setSubmitting }: any) => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setErrorMsg(null);

		const { ...payload } = {
			id: id === "new" ? undefined : id,
			...values,
		};

		setPassthroughHost(payload, {
			onError: (err: any) => setErrorMsg(<T id={err.message} />),
			onSuccess: (saved: PassthroughHost) => {
				// Saved either way, but nginx may have refused the config with this host in it.
				// The table shows nginx's error.
				if (saved?.meta?.nginxOnline === false) {
					showError(intl.formatMessage({ id: "passthrough-host.offline" }));
				} else {
					showObjectSuccess("passthrough-host", "saved");
				}
				remove();
			},
			onSettled: () => {
				setIsSubmitting(false);
				setSubmitting(false);
			},
		});
	};

	return (
		<>
			{(isLoading || (error && !data)) && (
				<Modal show={visible} onHide={remove}>
					{!isLoading && error && (
						<Alert variant="danger" className="m-3">
							{error?.message || "Unknown error"}
						</Alert>
					)}
					{isLoading && <Loading noLogo />}
				</Modal>
			)}
			{!isLoading && data && (
				<FormModal
					show={visible}
					onHide={remove}
					preventHide={isSubmitting}
					initialValues={
						{
							domainNames: data?.domainNames || [],
							forwardingHost: data?.forwardingHost,
							forwardingPort: data?.forwardingPort,
							certificateId: data?.certificateId || 0,
							meta: data?.meta || {},
						} as any
					}
					onSubmit={onSubmit}
				>
					{({ onHide }: any) => (
						<Form>
							<Modal.Header closeButton>
								<Modal.Title>
									<T
										id={data?.id ? "object.edit" : "object.add"}
										tData={{ object: "passthrough-host" }}
									/>
								</Modal.Title>
							</Modal.Header>
							<Modal.Body className="p-0">
								<Alert variant="danger" show={!!errorMsg} onClose={() => setErrorMsg(null)} dismissible>
									{errorMsg}
								</Alert>

								<div className="card m-0 border-0">
									<div className="card-header">
										<ul className="nav nav-tabs card-header-tabs" data-bs-toggle="tabs">
											<li className="nav-item" role="presentation">
												<a
													href="#tab-details"
													className="nav-link active"
													data-bs-toggle="tab"
													aria-selected="true"
													role="tab"
												>
													<T id="column.details" />
												</a>
											</li>
											<li className="nav-item" role="presentation">
												<a
													href="#tab-ssl"
													className="nav-link"
													data-bs-toggle="tab"
													aria-selected="false"
													tabIndex={-1}
													role="tab"
												>
													<T id="column.ssl" />
												</a>
											</li>
										</ul>
									</div>
									<div className="card-body">
										<div className="tab-content">
											<div className="tab-pane active show" id="tab-details" role="tabpanel">
												<DomainNamesField isWildcardPermitted dnsProviderWildcardSupported />
												<div className="row">
													<div className="col-md-8">
														<Field name="forwardingHost" validate={validateString(1, 255)}>
															{({ field, form }: any) => (
																<div className="mb-3">
																	<label className="form-label" htmlFor="forwardingHost">
																		<T id="stream.forward-host" />
																	</label>
																	<input
																		id="forwardingHost"
																		type="text"
																		className={`form-control ${form.errors.forwardingHost && form.touched.forwardingHost ? "is-invalid" : ""}`}
																		required
																		placeholder={intl.formatMessage({
																			id: "stream.forward-host.placeholder",
																		})}
																		{...field}
																	/>
																	{form.errors.forwardingHost ? (
																		<div className="invalid-feedback">
																			{form.errors.forwardingHost && form.touched.forwardingHost
																				? form.errors.forwardingHost
																				: null}
																		</div>
																	) : null}
																</div>
															)}
														</Field>
													</div>
													<div className="col-md-4">
														<Field name="forwardingPort" validate={validateNumber(1, 65535)}>
															{({ field, form }: any) => (
																<div className="mb-3">
																	<label className="form-label" htmlFor="forwardingPort">
																		<T id="host.forward-port" />
																	</label>
																	<input
																		id="forwardingPort"
																		type="number"
																		min={1}
																		max={65535}
																		className={`form-control ${form.errors.forwardingPort && form.touched.forwardingPort ? "is-invalid" : ""}`}
																		required
																		placeholder="eg: 443"
																		{...field}
																	/>
																	{form.errors.forwardingPort ? (
																		<div className="invalid-feedback">
																			{form.errors.forwardingPort && form.touched.forwardingPort
																				? form.errors.forwardingPort
																				: null}
																		</div>
																	) : null}
																</div>
															)}
														</Field>
													</div>
												</div>
												<small className="text-info">
													<T id="passthrough-host.help" />
												</small>
											</div>
											<div className="tab-pane" id="tab-ssl" role="tabpanel">
												<SSLCertificateField
													name="certificateId"
													label="ssl-certificate"
													forHttp={false}
												/>
												<p>
													<small className="text-info">
														<T id="passthrough-host.certificate.help" />
													</small>
												</p>
												<h3 className="py-2">
													<T id="passthrough-host.sync.title" />
												</h3>
												<SyncSecret host={data} />
											</div>
										</div>
									</div>
								</div>
							</Modal.Body>
							<Modal.Footer>
								<Button data-bs-dismiss="modal" onClick={onHide} disabled={isSubmitting}>
									<T id="cancel" />
								</Button>
								<Button
									type="submit"
									actionType="primary"
									className="ms-auto"
									data-bs-dismiss="modal"
									isLoading={isSubmitting}
									disabled={isSubmitting}
								>
									<T id="save" />
								</Button>
							</Modal.Footer>
						</Form>
					)}
				</FormModal>
			)}
		</>
	);
});

export { showPassthroughHostModal };
