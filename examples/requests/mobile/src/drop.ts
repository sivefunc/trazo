import { type ComponentRef, useEffect, useRef } from 'react'
import { Platform, type View } from 'react-native'

/**
 * Web only: `onFile` gets the file a person drags from their computer and drops on the element with
 * this ref. React Native has no drop event, so it listens on the element itself.
 */
export function useFileDrop(onFile: (file: File) => void) {
  const ref = useRef<ComponentRef<typeof View>>(null)
  const latest = useRef(onFile)
  latest.current = onFile
  useEffect(() => {
    const element = ref.current as unknown as HTMLElement | null
    if (Platform.OS !== 'web' || !element) return
    const over = (e: DragEvent) => e.preventDefault() // without this, the browser refuses the drop
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const file = e.dataTransfer?.files[0]
      if (file) latest.current(file)
    }
    element.addEventListener('dragover', over)
    element.addEventListener('drop', drop)
    return () => {
      element.removeEventListener('dragover', over)
      element.removeEventListener('drop', drop)
    }
  }, [])
  return ref
}
