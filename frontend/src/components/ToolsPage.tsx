import { useState } from 'react'
import { useMcpStatus } from '@/hooks/useMcpStatus'
import { McpConnectorDetails } from './McpConnectorDetails'

export function ToolsPage() {
  const { servers, error, reload } = useMcpStatus(true)
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const matches = servers.filter(server =>
    server.name.toLowerCase().includes(query) || server.tools.some(tool => tool.toLowerCase().includes(query)),
  )

  return <main className="h-full overflow-y-auto p-6">
    <h1 className="text-sm font-bold">Tools</h1>
    <input className="glass-input my-4 w-full max-w-md rounded-lg px-3 py-2 text-sm" placeholder="Search tools" value={search} onChange={event => setSearch(event.target.value)} />
    {error && <p role="alert" className="mb-3 text-xs text-red-500">{error}</p>}
    <div className="grid gap-3 md:grid-cols-2">
      {matches.map(server => <article key={server.name} className="space-y-2 rounded-xl border border-border p-3 dark:border-border-dark">
        <h2 className="text-xs font-semibold">{server.name}</h2>
        <McpConnectorDetails server={server} reload={reload} />
      </article>)}
      {!matches.length && !error && <p className="text-xs text-text-tertiary">{query ? 'No matching connectors or tools.' : 'No connectors saved.'}</p>}
    </div>
  </main>
}
