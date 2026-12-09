import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { loadModel } from './model'

/**
 * Marks the page `data-ready` on <html> once it has drawn: nothing says it is busy
 * (`data-busy`, such as the map while it lays out) and every image in sight has loaded, twice in
 * a row. `trazo shot` waits for it before the picture.
 */
function markReady() {
  let calm = 0
  const look = () => {
    const busy = document.querySelector('[data-busy]') !== null
    const shown = [...document.images].filter((img) => {
      const r = img.getBoundingClientRect()
      return (
        r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
      )
    })
    const drawn = document.getElementById('root')?.childElementCount ?? 0
    calm = !busy && drawn > 0 && shown.every((img) => img.complete) ? calm + 1 : 0
    if (calm >= 2) document.documentElement.dataset.ready = ''
    else setTimeout(look, 150)
  }
  setTimeout(look, 150)
}

const root = createRoot(document.getElementById('root') as HTMLElement)
loadModel().then(
  () => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
    markReady()
  },
  (e: unknown) =>
    root.render(
      <div className="pad">
        <h1 className="h1">The viewer could not load its data</h1>
        <p className="muted">{e instanceof Error ? e.message : String(e)}</p>
      </div>,
    ),
)
