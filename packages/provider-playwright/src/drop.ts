// `drop`: a file from the disk dropped on an element, as a person drags one from the desktop.
//
// The file reaches the page through a file input of Trazo's own that is never put in the document:
// Playwright hands Chromium the file's path (`setInputFiles` on a local browser), so Node never
// reads the file, a 150 MB one included, and the page sees none of the input's own events. The
// page then gets the drag's events with a `DataTransfer` that holds the input's files.

/**
 * In the page: drops `input`'s files at the point `x`, `y` (the middle of `on`), as a browser does
 * when a person lets go of files dragged from the desktop: `dragenter` and `dragover` on the element
 * there, then `drop` when the page cancelled the `dragover` (it takes a drop there), or else
 * `dragleave`, as when a person lets go where the page takes nothing. Returns why nothing was
 * dropped, or '' when the files were. Self-contained: the replay file writes its source.
 */
export function dropFiles(arg: {
  input: HTMLInputElement
  on: Element
  x: number
  y: number
}): string {
  const { input, on, x, y } = arg
  const target = document.elementFromPoint(x, y)
  if (!target || !(target === on || on.contains(target)))
    return `another element covers it at its middle (${target ? target.tagName.toLowerCase() : 'nothing'} there)`
  const data = new DataTransfer()
  for (const file of input.files ?? []) data.items.add(file)
  data.effectAllowed = 'all'
  const fire = (type: string) => {
    const event = new DragEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: x,
      clientY: y,
      dataTransfer: data,
    })
    target.dispatchEvent(event)
    return event
  }
  fire('dragenter')
  if (!fire('dragover').defaultPrevented) {
    fire('dragleave')
    return 'the page takes no drop there: its dragover was not cancelled (preventDefault), so a browser would not drop'
  }
  fire('drop')
  return ''
}
