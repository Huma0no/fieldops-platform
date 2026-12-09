// INV-02: a failed intake Confirm shows the server's message
// (frontend/dispatch/src/lib/confirm-error.mjs, LOBBY-CALL-INTAKE-SPEC Confirm failures).
describe('intake Confirm error text', () => {
  let confirmErrorText

  beforeAll(async () => {
    ({ confirmErrorText } = await import('../frontend/dispatch/src/lib/confirm-error.mjs'))
  })

  it('shows the server message and says the call is still in review', () => {
    const err = Object.assign(new Error('Invalid accessory "Foo": is not an existing catalog item'), { status: 400 })
    expect(confirmErrorText(err)).toBe('Confirm failed: Invalid accessory "Foo": is not an existing catalog item. The call is still in review.')
  })

  it('shows the production 500 message as sent', () => {
    expect(confirmErrorText(Object.assign(new Error('Internal server error'), { status: 500 })))
      .toBe('Confirm failed: Internal server error. The call is still in review.')
  })

  it('says there was no answer when the error carries no message', () => {
    expect(confirmErrorText(new Error(''))).toBe('Confirm failed: no answer from the server. The call is still in review.')
    expect(confirmErrorText(undefined)).toBe('Confirm failed: no answer from the server. The call is still in review.')
  })
})
