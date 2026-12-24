import { useEffect, useRef } from "react"

/**
 * Brings a section into view when the address asks for it with ?show=name, once, as soon as it has loaded.
 * A word after "?" is used, not after "#", because it survives being sent to sign in first.
 */
export function useShowSection<T extends HTMLElement>(name: string, ready: boolean) {
  const ref = useRef<T>(null)
  const shown = useRef(false)
  useEffect(() => {
    if (!ready || shown.current || new URLSearchParams(window.location.search).get("show") !== name) return
    shown.current = true
    ref.current?.scrollIntoView({ block: "start" })
  }, [name, ready])
  return ref
}
