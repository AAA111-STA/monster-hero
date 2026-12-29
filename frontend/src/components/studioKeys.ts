export function editingOutsideCanvas(e: KeyboardEvent, scope: string) {
  const target = e.target;
  if (e.defaultPrevented || e.isComposing || !(target instanceof Element)) return true;
  if (
    target.closest(
      'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="dialog"],.monaco-editor',
    )
  )
    return true;
  if (target !== document.body && !target.closest(scope)) return true;
  return !!document.querySelector('dialog[open],[aria-modal="true"],.rs-modal-backdrop,.arc-crs-backdrop');
}
