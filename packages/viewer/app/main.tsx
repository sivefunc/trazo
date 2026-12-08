import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { loadModel } from './model'

const root = createRoot(document.getElementById('root') as HTMLElement)
loadModel().then(
  () =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  (e: unknown) =>
    root.render(
      <div className="pad">
        <h1 className="h1">The viewer could not load its data</h1>
        <p className="muted">{e instanceof Error ? e.message : String(e)}</p>
      </div>,
    ),
)
