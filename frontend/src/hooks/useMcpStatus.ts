import { useState, useEffect, useCallback } from 'react'
import { apiClient } from '@/api/client'
import type { McpServer } from '@/types'

interface UseMcpStatusReturn {
  servers: McpServer[]
  isLoading: boolean
  error: string | null
  reload: () => void
}

/** Loads connected MCP servers + tools from /v1/mcp/status. Only fetch when a UI panel needs it. */
export function useMcpStatus(enabled: boolean): UseMcpStatusReturn {
  const [servers, setServers] = useState<McpServer[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const reload = useCallback(() => setReloadKey(k => k + 1), [])

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let pending = false
    const refresh = async () => {
      if (pending) return
      pending = true
      try {
        const data = await apiClient.fetchMcpStatus(controller.signal)
        if (!controller.signal.aborted) { setServers(data.servers ?? []); setError(null) }
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message ?? 'Failed to load MCP status')
      } finally {
        pending = false
        if (!controller.signal.aborted) setIsLoading(false)
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 3000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [enabled, reloadKey])

  return { servers, isLoading, error, reload }
}
