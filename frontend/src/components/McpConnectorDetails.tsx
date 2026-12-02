import { useState } from 'react'
import { parseConnectorArguments } from './ConnectorModal'
import { apiClient } from '@/api/client'
import type { McpServer } from '@/types'

export function connectorState(server: McpServer) {
  return server.state ?? (server.connected ? 'ready' : server.failureStage || server.message ? 'failed' : 'saved')
}

export function connectorStateLabel(server: McpServer) {
  const state = connectorState(server)
  return { saved: 'Saved', connecting: 'Connecting', ready: 'Ready', failed: 'Failed' }[state]
}

export function McpConnectorDetails({ server, reload, compact = false }: { server: McpServer; reload: () => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [editing, setEditing] = useState(false)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [newArgs, setNewArgs] = useState('')
  const [extraKey, setExtraKey] = useState('')
  const [extraValue, setExtraValue] = useState('')
  const [repository, setRepository] = useState('')
  const [path, setPath] = useState('README.md')
  const state = connectorState(server)
  const initialized = server.sessionInitialized ?? server.processRunning ?? server.connected
  const authStatus = {
    configured: 'Credential configured · Account unverified',
    verified: 'Account verified',
    rejected: 'Credential or access rejected',
    missing: 'Credential missing',
    unverified: 'Account unverified',
  }[server.authenticationStatus ?? 'unverified']
  const perform = async (action: () => Promise<string>) => {
    setBusy(true)
    setResult('')
    try { setResult(await action()) }
    catch (error) { setResult((error as Error).message) }
    finally { setBusy(false); reload() }
  }
  const button = 'font-semibold text-accent underline disabled:opacity-50'
  const input = 'glass-input rounded-lg px-2 py-1 text-xs'
  return <div className="space-y-2 text-xs">
    <p className="text-text-tertiary">{connectorStateLabel(server)} · {server.tools.length} tools discovered · {authStatus}</p>
    {server.message && <p className="text-text-secondary dark:text-text-dark-secondary">{server.message}</p>}
    <div className="flex flex-wrap gap-3">
      <button className={button} disabled={busy || !initialized} onClick={() => void perform(async () => (await apiClient.testMcpConnection(server.name)).verified ?? 'MCP session responded')}>Test connection</button>
      {state !== 'ready' && <button className={button} disabled={busy || state === 'connecting'} onClick={() => void perform(async () => { await apiClient.reconnectMcpServer(server.name); return 'Connector restarted' })}>{initialized ? 'Reconnect' : 'Retry'}</button>}
      <button className={button} onClick={() => { setEditing(!editing); setFields({}); setExtraKey(''); setExtraValue(''); setNewArgs('') }}>Replace credentials</button>
    </div>
    {editing && <form className="grid gap-2" onSubmit={event => {
      event.preventDefault()
      const env = Object.fromEntries(Object.entries(fields).filter(([, value]) => value))
      if (extraKey.trim() && extraValue) env[extraKey.trim()] = extraValue
      if (env.OPENAPI_MCP_HEADERS) env.OPENAPI_MCP_HEADERS = JSON.stringify({ Authorization: `Bearer ${env.OPENAPI_MCP_HEADERS}`, 'Notion-Version': '2022-06-28' })
      const args = newArgs.trim() ? parseConnectorArguments(newArgs) : undefined
      if (!Object.keys(env).length && !args) return
      setFields({}); setExtraValue(''); setNewArgs('')
      void perform(async () => {
        const { connected } = await apiClient.replaceMcpCredentials(server.name, env, args)
        setEditing(false)
        return connected ? 'Credentials saved and connector restarted' : 'Credentials saved. Check the connector state and retry.'
      })
    }}>
      {(server.credentialFields ?? []).map(key => (
        <label key={key} className="grid gap-1">{key === 'OPENAPI_MCP_HEADERS' ? 'Notion integration token' : key}
          <input className={input} type="password" autoComplete="new-password" value={fields[key] ?? ''} onChange={event => setFields(previous => ({ ...previous, [key]: event.target.value }))} placeholder="Leave blank to keep existing value" />
        </label>
      ))}
      <label className="grid gap-1">Additional variable name<input className={input} value={extraKey} onChange={event => setExtraKey(event.target.value)} /></label>
      <label className="grid gap-1">Additional value<input className={input} type="password" autoComplete="new-password" value={extraValue} onChange={event => setExtraValue(event.target.value)} /></label>
      <label className="grid gap-1">Replacement command arguments<input className={input} type="password" autoComplete="new-password" value={newArgs} onChange={event => setNewArgs(event.target.value)} placeholder="Leave blank to keep existing arguments" /></label>
      <button className={button} disabled={busy} type="submit">Save and reconnect</button>
    </form>}
    {!compact && server.accountCheck && initialized && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault()
      void perform(async () => (await apiClient.verifyMcpAccount(server.name, repository, path)).verified)
    }}>
      {server.accountCheck === 'github' && <>
        <label className="grid gap-1">Test repository<input className={input} required placeholder="owner/repository" value={repository} onChange={event => setRepository(event.target.value)} /></label>
        <label className="grid gap-1">File path<input className={input} required value={path} onChange={event => setPath(event.target.value)} /></label>
      </>}
      <button className={button} type="submit" disabled={busy || (server.accountCheck === 'linkedin' && server.authenticationStatus === 'missing')}>{server.accountCheck === 'github' ? 'Test GitHub read' : 'Verify account access'}</button>
    </form>}
    {result && <p role="status">{result}</p>}
    {server.tools.length > 0 && <details open={!compact}>
      <summary className="cursor-pointer text-text-tertiary">Discovered tools</summary>
      <ul className="mt-1 flex flex-wrap gap-2">
      {server.tools.map(tool => <li className="rounded border border-border px-2 py-1 dark:border-border-dark" key={tool}>
        <span className="font-mono">{tool}</span> · {server.toolEffects?.[tool] === 'read' ? 'Read' : server.toolEffects?.[tool] === 'write' ? 'Write' : 'Effect unknown'}
      </li>)}
      </ul>
    </details>}
  </div>
}
