import { useEffect, useRef, useState } from 'react'
import { HttpResponseError } from '@/api/client'
import { useAuth } from '@/hooks/useAuth'

const REFRESH_MS = 30_000

export function useMonitor<T>(load: (signal: AbortSignal) => Promise<T>) {
  const { logout } = useAuth()
  const [snapshot, setSnapshot] = useState<T | null>(null)
  const [stale, setStale] = useState(false)
  const [loading, setLoading] = useState(true)
  const refresh = useRef<() => void>(() => {})

  useEffect(() => {
    const controller = new AbortController()
    let active = false
    async function check() {
      if (active || controller.signal.aborted) return
      active = true
      setLoading(true)
      try {
        const data = await load(controller.signal)
        if (controller.signal.aborted) return
        setSnapshot(data)
        setStale(false)
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof HttpResponseError && error.status === 401) logout()
        else setStale(true)
      } finally {
        active = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    refresh.current = () => { void check() }
    refresh.current()
    const timer = window.setInterval(refresh.current, REFRESH_MS)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [load, logout])

  return { snapshot, stale, loading, refresh: () => refresh.current() }
}
