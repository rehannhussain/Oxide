import { useEffect, useRef } from 'react'

const EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'] as const

/** Calls onIdle after `minutes` without user activity. Shared across tabs via localStorage. */
export function useIdleLogout(minutes: number | null | undefined, onIdle: () => void) {
  const onIdleRef = useRef(onIdle)
  useEffect(() => {
    onIdleRef.current = onIdle
  }, [onIdle])

  useEffect(() => {
    if (!minutes) return
    const KEY = 'shopstock.lastActivity'
    const limit = minutes * 60_000
    const touch = () => localStorage.setItem(KEY, String(Date.now()))
    touch()
    EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true }))
    const timer = window.setInterval(() => {
      const last = Number(localStorage.getItem(KEY) ?? Date.now())
      if (Date.now() - last >= limit) onIdleRef.current()
    }, 15_000)
    return () => {
      EVENTS.forEach((e) => window.removeEventListener(e, touch))
      window.clearInterval(timer)
    }
  }, [minutes])
}
