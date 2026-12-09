// INV-02: a failed intake Confirm is never silent (LOBBY-CALL-INTAKE-SPEC,
// Confirm failures). The call stays in review; this text is shown under the form.
export function confirmErrorText (err) {
  const detail = err?.message || 'no answer from the server'
  return `Confirm failed: ${detail}. The call is still in review.`
}
