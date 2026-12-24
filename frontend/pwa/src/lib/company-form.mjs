/**
 * Company Google Form Prefilled Links (FieldOps PWA Re-export)
 *
 * Role: Preserves the existing PWA module path by re-exporting the shared pure
 * builder from `frontend/shared/company-form.mjs`.
 *
 * Guardrails: Keep as a thin re-export with no duplicated constants or logic so
 * FieldOps PWA and Dispatch always generate identical links.
 */

export { COMPANY_FORM_URL, formNumber, companyFormLinks } from '../../../shared/company-form.mjs'
