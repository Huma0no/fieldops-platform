// Reports → Share (fieldops/REPORTS-SPEC.md): on a phone the share sheet,
// otherwise the clipboard. Resolves 'shared', 'cancelled' or 'copied'.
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
