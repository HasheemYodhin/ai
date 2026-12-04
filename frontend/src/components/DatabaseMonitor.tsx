import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { apiClient, type AdminDatabaseSnapshot, type AdminDatabaseStatus } from '@/api/client'
import { useMonitor } from '@/hooks/useMonitor'
import { formatBytes as bytes } from '@/lib/formatBytes'

const panel = 'rounded-2xl border border-border bg-surface p-4 dark:border-border-dark dark:bg-surface-dark-secondary'
const muted = 'text-text-secondary dark:text-text-dark-secondary'
const statuses: Record<AdminDatabaseStatus, { label: string; color: string }> = {
  healthy: { label: 'Healthy', color: 'text-green-700 dark:text-green-400' },
  degraded: { label: 'Degraded', color: 'text-amber-700 dark:text-amber-400' },
  unavailable: { label: 'Unavailable', color: 'text-red-700 dark:text-red-400' },
  not_initialized: { label: 'Not initialized', color: muted },
}

const loadDatabase = (signal: AbortSignal) => apiClient.adminDatabase(signal)

export function DatabaseMonitor() {
  const { snapshot, stale, loading, refresh } = useMonitor(loadDatabase)
  return <MonitorFrame label="Database monitoring" stale={stale} loading={loading} refresh={refresh}>
    {snapshot && <DatabaseReadings snapshot={snapshot} stale={stale} />}
  </MonitorFrame>
}

export function MonitorFrame({ label, stale, loading, refresh, children }: {
  label: string
  stale: boolean
  loading: boolean
  refresh: () => void
  children: ReactNode
}) {
  return <section aria-label={label} className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className={`text-sm ${muted}`}>Refreshes every 30 seconds while this view is open.</p>
      <button type="button" disabled={loading} onClick={refresh}
        className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-tertiary disabled:opacity-50 dark:border-border-dark dark:hover:bg-surface-dark-tertiary">
        <RefreshCw className="h-4 w-4" aria-hidden="true" /> {loading ? 'Checking…' : 'Refresh'}
      </button>
    </div>
    {stale && <p role="alert" className="rounded-xl border border-red-500/30 p-3 text-sm text-red-700 dark:text-red-400">The monitor could not get a fresh reading. Check whether the Dabba server is reachable, then refresh.</p>}
    {children}
  </section>
}

export function DatabaseReadings({ snapshot, stale }: { snapshot: AdminDatabaseSnapshot; stale: boolean }) {
  const status = statuses[snapshot.status]
  return <>
      <div className={`${panel} flex flex-wrap items-start justify-between gap-3`}>
        <div>
          <h2 className="text-base font-semibold">{snapshot.engine === 'sqlite' ? 'SQLite' : 'PostgreSQL'}</h2>
          <p className={`text-sm font-medium ${stale ? muted : status.color}`}>{stale ? `Last reading · ${status.label}` : status.label}</p>
        </div>
        <p className={`text-xs ${muted}`}>Checked <time dateTime={new Date(snapshot.checkedAt).toISOString()}>{new Date(snapshot.checkedAt).toLocaleString()}</time></p>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {snapshot.databases.map(database => {
          const current = statuses[database.status]
          return <div key={database.label} className={panel}>
            <h2 className="text-base font-semibold">{database.label}</h2>
            <p className={`mt-1 text-sm font-medium ${current.color}`}>{current.label}</p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              {database.latencyMs != null && <Metric label="Check response time" value={`${database.latencyMs} ms`} />}
              {database.sizeBytes != null && <Metric label={snapshot.engine === 'sqlite' ? 'Database file' : 'Database size'} value={bytes(database.sizeBytes)} />}
              {database.walBytes != null && <Metric label="Write-ahead log" value={bytes(database.walBytes)} />}
              {database.journalMode && <Metric label="Journal mode" value={database.journalMode} />}
              {database.connections != null && <Metric label="Database client connections" value={database.connections.toLocaleString()} />}
            </dl>
            {database.activity && <PostgresActivity activity={database.activity} />}
            {database.status === 'not_initialized' && <p className={`text-sm ${muted}`}>Dabba creates this store when it is first used.</p>}
            {database.status === 'degraded' && <p className={`text-sm ${muted}`}>The database responded, but Dabba could not read storage or connection metrics.</p>}
            {database.status === 'unavailable' && <p className={`text-sm ${muted}`}>Dabba could not read this database. Check the deployment’s database configuration or storage.</p>}
          </div>
        })}
      </div>
      {snapshot.engine === 'postgresql'
        ? <PostgresHost resources={snapshot.hostResources} />
        : <p className={`text-sm ${muted}`}>SQLite runs inside Dabba. Its CPU and memory are included in the backend process readings.</p>}
      {snapshot.engine === 'postgresql' ? <PostgresStorage snapshot={snapshot} /> : snapshot.storage && snapshot.storage.totalBytes > 0 && <div className={panel}>
        <h2 className="text-base font-semibold">Platform storage volume</h2>
        <meter aria-label="Platform storage used" className="mt-2 h-4 w-full"
          min={0} max={snapshot.storage.totalBytes} value={snapshot.storage.totalBytes - snapshot.storage.freeBytes} />
        <p className={`text-sm ${muted}`}>{bytes(snapshot.storage.freeBytes)} free of {bytes(snapshot.storage.totalBytes)}</p>
      </div>}
  </>
}

const storageIssues = {
  unconfigured: 'Disk capacity is unavailable. Configure a mounted PostgreSQL volume or set a database storage budget.',
  volume_unavailable: 'The configured PostgreSQL volume is unreadable. Check that the volume is mounted and accessible to Dabba.',
  invalid_limit: 'Set DABBA_POSTGRES_STORAGE_LIMIT_BYTES to a positive whole number of bytes.',
  size_unavailable: 'The storage budget is configured. Remaining space will appear when PostgreSQL reports the database size.',
} as const

function PostgresStorage({ snapshot }: { snapshot: AdminDatabaseSnapshot }) {
  const { storage, storageIssue } = snapshot
  if (!storage || !storage.source || storage.usedBytes == null || storage.totalBytes <= 0) {
    return <section className={panel}>
      <h2 className="text-base font-semibold">PostgreSQL disk space</h2>
      <p className={`mt-1 text-sm ${muted}`}>{storageIssues[storageIssue ?? 'unconfigured']}</p>
    </section>
  }

  const budget = storage.source === 'postgres_budget'
  const usedPercent = Math.round(storage.usedBytes / storage.totalBytes * 100)
  return <section className={`${panel} space-y-3`}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-base font-semibold">{budget ? 'PostgreSQL storage budget' : 'PostgreSQL disk space'}</h2>
      <p className={`text-sm font-medium ${muted}`}>{usedPercent}% used</p>
    </div>
    <meter aria-label={budget ? 'PostgreSQL storage budget used' : 'PostgreSQL disk space used'} className="h-4 w-full"
      min={0} max={storage.totalBytes} value={Math.min(storage.totalBytes, storage.usedBytes)} />
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      <Metric label="Used" value={bytes(storage.usedBytes)} />
      <Metric label={budget ? 'Remaining budget' : 'Available'} value={bytes(storage.freeBytes)} />
      <Metric label="Capacity" value={bytes(storage.totalBytes)} />
    </dl>
    <p className={`text-xs ${muted}`}>{budget
      ? 'Estimated from the size of this database and the configured budget.'
      : storage.source === 'postgres_prometheus'
        ? 'Measured on the PostgreSQL host’s configured filesystem by Prometheus.'
        : 'Measured on the PostgreSQL volume mounted in Dabba.'}</p>
  </section>
}

function PostgresActivity({ activity }: { activity: NonNullable<AdminDatabaseSnapshot['databases'][number]['activity']> }) {
  const reads = activity.cacheHits + activity.blocksRead
  return <section className="mt-4 border-t border-border pt-4 dark:border-border-dark">
    <h3 className="text-sm font-semibold">Database activity</h3>
    <p className={`mb-2 text-xs ${muted}`}>Totals since PostgreSQL statistics were reset.</p>
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
      <Metric label="Committed transactions" value={activity.commits.toLocaleString()} />
      <Metric label="Rolled-back transactions" value={activity.rollbacks.toLocaleString()} />
      <Metric label="Buffer cache hit rate" value={reads ? `${(100 * activity.cacheHits / reads).toFixed(1)}%` : 'Unavailable'} />
      <Metric label="Temporary files written" value={bytes(activity.tempBytes)} />
      <Metric label="Deadlocks" value={activity.deadlocks.toLocaleString()} />
    </dl>
  </section>
}

function PostgresHost({ resources }: { resources: AdminDatabaseSnapshot['hostResources'] }) {
  return <section className={panel}>
    <h2 className="text-base font-semibold">PostgreSQL host resources</h2>
    {resources?.status === 'available' ? <>
      <p className={`mt-1 text-xs ${muted}`}>Host-wide measurements from Prometheus.</p>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <Metric label="Host CPU (5-minute average)" value={resources.cpuPercent == null ? 'Unavailable' : `${resources.cpuPercent}%`} />
        <Metric label="Host memory used" value={resources.memoryBytes == null || resources.memoryTotalBytes == null
          ? 'Unavailable' : `${bytes(resources.memoryBytes)} of ${bytes(resources.memoryTotalBytes)}`} />
      </dl>
    </> : <p className={`mt-1 text-sm ${muted}`}>{resources?.status === 'unavailable'
      ? 'Host telemetry is unavailable. Check the Prometheus connection and PostgreSQL host target.'
      : 'Configure Prometheus for the PostgreSQL host to see its CPU and memory usage.'}</p>}
  </section>
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div><dt className={muted}>{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>
}
