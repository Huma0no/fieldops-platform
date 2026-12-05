// Reports → Day share (fieldops/REPORTS-SPEC.md).

// Day text (shared/REPORT-TEXT.md): the Sent lines in generation order, then
// the sum of their totals. Empty when there is no line.
export function buildDayText (lines) {
  if (!lines.length) return ''
  const ordered = [...lines].sort((a, b) => Date.parse(a.generatedAt) - Date.parse(b.generatedAt))
  const total = ordered.reduce((sum, line) => sum + Number(line.totalPrice ?? 0), 0)
  return [...ordered.map(line => line.text), `Day total $${Number(total.toFixed(2))}`].join('\n')
}

// On a phone the share sheet, otherwise the clipboard.
// Resolves 'shared', 'cancelled' or 'copied'.
export async function shareReportText (text, {
  nav = navigator,
  isPhone = matchMedia('(pointer: coarse)').matches,
} = {}) {
  if (isPhone && typeof nav.share === 'function') {
    try {
      await nav.share({ text })
      return 'shared'
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled'
      throw err
    }
  }
  await nav.clipboard.writeText(text)
  return 'copied'
}
