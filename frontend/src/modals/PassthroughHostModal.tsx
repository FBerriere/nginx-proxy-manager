import EasyModal, { type InnerModalProps } from "ez-modal-react";
import { Field, Form } from "formik";
import { type ReactNode, useState } from "react";
import { Alert } from "react-bootstrap";
import Modal from "react-bootstrap/Modal";
import type { PassthroughHost } from "src/api/backend";
import { Button, DomainNamesField, Loading } from "src/components";
import { FormModal } from "src/components/Form";
import { usePassthroughHost, useSetPassthroughHost } from "src/hooks";
import { intl, T } from "src/locale";
import { validateNumber, validateString } from "src/modules/Validations";
import { showError, showObjectSuccess } from "src/notifications";

const showPassthroughHostModal = (id: number | "new") => {
	EasyModal.show(PassthroughHostModal, { id });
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
							<Modal.Body>
								<Alert variant="danger" show={!!errorMsg} onClose={() => setErrorMsg(null)} dismissible>
									{errorMsg}
								</Alert>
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
