// PDF review systems (D9-01, dispatch/LOBBY-CALL-INTAKE-SPEC.md): extraction
// only suggests; the review always offers at least one system to fill.

export function emptySystem () {
  return { indoorModel: '', outdoorModel: '', coilModel: '' }
}

// The extracted systems as editable copies, or one empty system when none was read.
export function reviewSystems (extracted) {
  return extracted?.length ? extracted.map(sys => ({ ...sys })) : [emptySystem()]
}
