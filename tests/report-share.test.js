// Reports → Share (frontend/pwa/src/lib/report-share.mjs, fieldops/REPORTS-SPEC.md).
describe('Share the Report text line', () => {
  let m

  beforeAll(async () => {
    m = await import('../frontend/pwa/src/lib/report-share.mjs')
  })

  const LINE = '4910 LITTLE METALMARK DRIVE, Finish/ AC & Heat started $20, total $60'
  const nav = (overrides = {}) => ({
    share: jest.fn().mockResolvedValue(undefined),
    clipboard: { writeText: jest.fn().mockResolvedValue(undefined) },
    ...overrides,
  })

  it('opens the share sheet on a phone, with the line as text', async () => {
    const n = nav()
    await expect(m.shareReportText(LINE, { nav: n, isPhone: true })).resolves.toBe('shared')
    expect(n.share).toHaveBeenCalledWith({ text: LINE })
    expect(n.clipboard.writeText).not.toHaveBeenCalled()
  })

  it('treats a dismissed share sheet as cancelled, not an error', async () => {
    const abort = Object.assign(new Error('dismissed'), { name: 'AbortError' })
    const n = nav({ share: jest.fn().mockRejectedValue(abort) })
    await expect(m.shareReportText(LINE, { nav: n, isPhone: true })).resolves.toBe('cancelled')
  })

  it('rejects when the share sheet refuses for another reason', async () => {
    const refused = Object.assign(new Error('no activation'), { name: 'NotAllowedError' })
    const n = nav({ share: jest.fn().mockRejectedValue(refused) })
    await expect(m.shareReportText(LINE, { nav: n, isPhone: true })).rejects.toBe(refused)
  })

  it('copies the line on a desktop, even where a share sheet exists', async () => {
    const n = nav()
    await expect(m.shareReportText(LINE, { nav: n, isPhone: false })).resolves.toBe('copied')
    expect(n.clipboard.writeText).toHaveBeenCalledWith(LINE)
    expect(n.share).not.toHaveBeenCalled()
  })

  it('copies the line on a phone without a share sheet', async () => {
    const n = nav({ share: undefined })
    await expect(m.shareReportText(LINE, { nav: n, isPhone: true })).resolves.toBe('copied')
    expect(n.clipboard.writeText).toHaveBeenCalledWith(LINE)
  })
})
