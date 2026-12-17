// React tells developer tools about every committed tree through `__REACT_DEVTOOLS_GLOBAL_HOOK__`,
// release builds too (React Native's Fabric renderer injects itself when the hook exists before it
// loads). The helper keeps the roots it hears about. Installed when this module loads, so the app's
// entry imports the helper before anything renders.

import type { Fiber } from './fiber.ts'

interface FiberRoot {
  current: Fiber | null
}

type Hook = {
  supportsFiber?: boolean
  isDisabled?: boolean
  inject?: (renderer: unknown) => number
  onCommitFiberRoot?: (id: number, root: FiberRoot, ...rest: unknown[]) => void
  onCommitFiberUnmount?: (...args: unknown[]) => void
  onPostCommitFiberRoot?: (...args: unknown[]) => void
  checkDCE?: () => void
  renderers?: Map<number, unknown>
}

const roots = new Set<FiberRoot>()

/** Starts hearing React's commits on `g`, alone or alongside developer tools already there. */
export function installHook(g: Record<string, unknown>): void {
  const key = '__REACT_DEVTOOLS_GLOBAL_HOOK__'
  const heard = (root: FiberRoot) => {
    if (root.current?.child) roots.add(root)
    else roots.delete(root)
  }
  const existing = g[key] as Hook | undefined
  if (existing && typeof existing === 'object') {
    const before = existing.onCommitFiberRoot
    existing.onCommitFiberRoot = function (this: Hook, id, root, ...rest) {
      heard(root)
      return before?.call(this, id, root, ...rest)
    }
    return
  }
  let next = 0
  const renderers = new Map<number, unknown>()
  const hook: Hook = {
    supportsFiber: true,
    isDisabled: false,
    renderers,
    inject: (renderer) => {
      injected += 1
      next += 1
      renderers.set(next, renderer)
      return next
    },
    onCommitFiberRoot: (_id, root) => heard(root),
    onCommitFiberUnmount: () => {},
    onPostCommitFiberRoot: () => {},
    checkDCE: () => {},
  }
  g[key] = hook
}

/**
 * A root found from inside it: a fiber of the app's tree (the wrapper `startTrazoAgent` puts around each
 * root), walked up to the root. For when React Native's renderer loaded before the hook was there.
 */
export function rootOf(fiber: Fiber | null | undefined): void {
  for (let f = fiber; f; f = f.return)
    if (f.tag === 3 && f.stateNode && typeof f.stateNode === 'object') {
      roots.add(f.stateNode as FiberRoot)
      return
    }
}

/** What the hook heard, for `about`. */
export function heard(): { roots: number; renderers: number } {
  return { roots: roots.size, renderers: injected }
}
let injected = 0

/** The committed trees React holds now, in the order they were first mounted. */
export function currentRoots(): Fiber[] {
  return [...roots].flatMap((r) => (r.current?.child ? [r.current] : []))
}
