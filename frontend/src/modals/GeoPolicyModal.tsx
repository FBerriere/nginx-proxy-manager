import { countries as countryCodes } from "country-flag-icons";
import EasyModal, { type InnerModalProps } from "ez-modal-react";
import { Field, Form } from "formik";
import { type ReactNode, useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import Modal from "react-bootstrap/Modal";
import Select from "react-select";
import { Button, Loading } from "src/components";
import { FormModal } from "src/components/Form";
import { useGeoPolicy, usePassthroughHosts, useProxyHosts, useSetGeoPolicy } from "src/hooks";
import { getLocale, intl, T } from "src/locale";
import { validateString } from "src/modules/Validations";
import { showObjectSuccess } from "src/notifications";

const showGeoPolicyModal = (id: number | "new") => {
	EasyModal.show(GeoPolicyModal, { id });
};

type Option = { label: string; value: any };

// Country names in the language of the interface, from the browser. No list to maintain here.
const useCountryOptions = (): Option[] => {
	const locale = getLocale();
	return useMemo(() => {
		let names: Intl.DisplayNames | null = null;
		try {
			names = new Intl.DisplayNames([locale, "en"], { type: "region" });
		} catch {
			// codes only
		}
		return countryCodes
			.map((code: string) => {
				let name: string | undefined;
				try {
					name = names?.of(code);
				} catch {
					// not a region this browser knows
				}
				return { value: code, label: name && name !== code ? `${name} (${code})` : code };
			})
			.sort((a: Option, b: Option) => a.label.localeCompare(b.label));
	}, [locale]);
};

interface MultiProps {
	name: string;
	label: string;
	options: Option[];
	required?: boolean;
}
const MultiSelectField = ({ name, label, options, required }: MultiProps) => (
	<Field name={name} validate={(value: any[]) => (required && !value?.length ? intl.formatMessage({ id: "error.required" }) : undefined)}>
		{({ field, form }: any) => (
			<div className="mb-3">
				<label className="form-label" htmlFor={name}>
					<T id={label} />
				</label>
				<Select
					className="react-select-container"
					classNamePrefix="react-select"
					inputId={name}
					isMulti
					closeMenuOnSelect={false}
					options={options}
					placeholder=""
					value={options.filter((option) => field.value?.includes(option.value))}
					onChange={(selected) =>
						form.setFieldValue(
							name,
							selected.map((option) => option.value),
						)
					}
				/>
				{form.errors[name] && form.touched[name] ? <small className="text-danger">{form.errors[name]}</small> : null}
			</div>
		)}
	</Field>
);

interface Props extends InnerModalProps {
	id: number | "new";
}
const GeoPolicyModal = EasyModal.create(({ id, visible, remove }: Props) => {
	const { data, isLoading, error } = useGeoPolicy(id);
	const { data: proxyHosts } = useProxyHosts();
	const { data: passthroughHosts } = usePassthroughHosts();
	const { mutate: setGeoPolicy } = useSetGeoPolicy();
	const countryOptions = useCountryOptions();
	const [errorMsg, setErrorMsg] = useState<ReactNode | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const hostOptions = (hosts?: { id: number; domainNames: string[] }[]): Option[] =>
		(hosts || []).map((host) => ({ value: host.id, label: host.domainNames.join(", ") }));

	const onSubmit = async (values: any, { setSubmitting }: any) => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setErrorMsg(null);

		const { ...payload } = {
			id: id === "new" ? undefined : id,
			...values,
		};

		setGeoPolicy(payload, {
			onError: (err: any) => setErrorMsg(<T id={err.message} />),
			onSuccess: () => {
				showObjectSuccess("geo-policy", "saved");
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
							name: data?.name,
							mode: data?.mode || "allow",
							countries: data?.countries || [],
							proxyHostIds: data?.proxyHostIds || [],
							passthroughHostIds: data?.passthroughHostIds || [],
							meta: data?.meta || {},
						} as any
					}
					onSubmit={onSubmit}
				>
					{({ onHide }: any) => (
						<Form>
							<Modal.Header closeButton>
								<Modal.Title>
									<T id={data?.id ? "object.edit" : "object.add"} tData={{ object: "geo-policy" }} />
								</Modal.Title>
							</Modal.Header>
							<Modal.Body>
								<Alert variant="danger" show={!!errorMsg} onClose={() => setErrorMsg(null)} dismissible>
									{errorMsg}
								</Alert>
								<Field name="name" validate={validateString(1, 100)}>
									{({ field, form }: any) => (
										<div className="mb-3">
											<label htmlFor="name" className="form-label">
												<T id="column.name" />
											</label>
											<input
												id="name"
												type="text"
												required
												autoComplete="off"
												className={`form-control ${form.errors.name && form.touched.name ? "is-invalid" : ""}`}
												{...field}
											/>
											{form.errors.name ? (
												<div className="invalid-feedback">
													{form.errors.name && form.touched.name ? form.errors.name : null}
												</div>
											) : null}
										</div>
									)}
								</Field>
								<Field name="mode">
									{({ field }: any) => (
										<div className="mb-3">
											{["allow", "block"].map((mode) => (
												<label key={mode} className="form-check">
													<input
														className="form-check-input"
														type="radio"
														name={field.name}
														value={mode}
														checked={field.value === mode}
														onChange={field.onChange}
													/>
													<span className="form-check-label">
														<T id={`geo-policy.mode.${mode}`} />
													</span>
												</label>
											))}
										</div>
									)}
								</Field>
								<MultiSelectField
									name="countries"
									label="geo-policy.countries"
									options={countryOptions}
									required
								/>
								<MultiSelectField name="proxyHostIds" label="proxy-hosts" options={hostOptions(proxyHosts)} />
								<MultiSelectField
									name="passthroughHostIds"
									label="passthrough-hosts"
									options={hostOptions(passthroughHosts)}
								/>
								<small className="text-info">
									<T id="geo-policy.help" />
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

export { showGeoPolicyModal };
