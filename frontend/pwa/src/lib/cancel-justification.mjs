/**
 * Cancel Report Justification Gate
 *
 * Role: Checks whether a Cancel-originated visit has at least one note or one
 * answered checklist item (`yes` / `no`) before generating its report.
 *
 * Guardrails: Applies strictly to confirmed Cancel-mode visits; never blocks
 * normally started visits. Normalizes checklist values case-insensitively.
 */

export function isCancelJustificationMissing ({ notes, checklist }) {
  const notesEmpty = !notes || notes.trim() === ''
  const checklistEmpty = !Object.values(checklist ?? {}).some(v => {
    const normalized = String(v ?? '').trim().toLowerCase()
    return normalized === 'yes' || normalized === 'no'
  })
  return notesEmpty && checklistEmpty
}
