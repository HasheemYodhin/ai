import { Activity, CircleAlert, Clock3, Gauge } from 'lucide-react'
import { apiClient, type AdminOperationsSnapshot } from '@/api/client'
import { DatabaseReadings, MonitorFrame } from '@/components/DatabaseMonitor'
import { useMonitor } from '@/hooks/useMonitor'
import { formatBytes } from '@/lib/formatBytes'

const loadOperations = (signal: AbortSignal) => apiClient.adminOperations(signal)
const panel = 'rounded-2xl border border-border bg-surface p-4 dark:border-border-dark dark:bg-surface-dark-secondary'
const muted = 'text-text-secondary dark:text-text-dark-secondary'
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

function duration(seconds: number) {
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

export function OperationsDashboard() {
  const { snapshot, stale, loading, refresh } = useMonitor(loadOperations)

  return <MonitorFrame label="Operations dashboard" stale={stale} loading={loading} refresh={refresh}>
    {snapshot && <>
      <BackendReadings backend={snapshot.backend} stale={stale} />
      <section aria-labelledby="operations-database" className="space-y-3">
        <h2 id="operations-database" className="text-lg font-semibold">Database</h2>
        <DatabaseReadings snapshot={snapshot.database} stale={stale} />
      </section>
    </>}
  </MonitorFrame>
}

function BackendReadings({ backend, stale }: { backend: AdminOperationsSnapshot['backend']; stale: boolean }) {
  const cards = [
    { label: 'Uptime', value: duration(backend.uptimeSeconds), icon: Clock3 },
    { label: 'API responses', value: backend.requests.toLocaleString(), icon: Activity },
    { label: 'Server errors (5xx)', value: backend.serverErrors.toLocaleString(), icon: CircleAlert },
    { label: 'Avg. time to headers', value: backend.averageResponseMs == null ? '—' : `${backend.averageResponseMs} ms`, icon: Gauge },
  ]
  return <section aria-labelledby="operations-backend" className="space-y-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="operations-backend" className="text-lg font-semibold">Backend</h2>
      <p className={`text-sm ${muted}`}>{stale ? 'Last reading' : 'Responding'} · v{backend.version} · Local model {backend.localModelLoaded ? 'loaded' : 'unloaded'}</p>
    </div>
    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map(({ label, value, icon: Icon }) => <div key={label} className={panel}>
        <dt className={`flex items-center gap-2 text-sm ${muted}`}><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}</dt>
        <dd className="mt-2 text-2xl font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <BackendResources resources={backend.resources} />
    <TrafficChart traffic={backend.traffic} />
  </section>
}

function BackendResources({ resources }: { resources: AdminOperationsSnapshot['backend']['resources'] }) {
  const disk = resources?.disk
  return <div className={`${panel} space-y-3`}>
    <div>
      <h3 className="font-semibold">Backend resource usage</h3>
      <p className={`text-xs ${muted}`}>CPU and memory are for this process. CPU at 100% uses one logical core.</p>
    </div>
    <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
      <div><dt className={muted}>Process CPU</dt><dd className="font-semibold tabular-nums">{resources?.cpuPercent == null ? 'Unavailable' : `${resources.cpuPercent}%`}</dd></div>
      <div><dt className={muted}>Process memory (RSS)</dt><dd className="font-semibold tabular-nums">{resources?.memoryBytes == null ? 'Unavailable' : formatBytes(resources.memoryBytes)}</dd></div>
      <div><dt className={muted}>Process threads</dt><dd className="font-semibold tabular-nums">{resources?.threads ?? 'Unavailable'}</dd></div>
      <div><dt className={muted}>Dabba data volume</dt><dd className="font-semibold tabular-nums">{disk ? `${formatBytes(disk.usedBytes)} used` : 'Unavailable'}</dd></div>
    </dl>
    {disk && disk.totalBytes > 0 && <div>
      <meter aria-label="Dabba data volume used" min={0} max={disk.totalBytes} value={disk.usedBytes} className="h-4 w-full" />
      <p className={`text-xs ${muted}`}>{formatBytes(disk.freeBytes)} available of {formatBytes(disk.totalBytes)}</p>
    </div>}
  </div>
}

function TrafficChart({ traffic }: { traffic: AdminOperationsSnapshot['backend']['traffic'] }) {
  const max = Math.max(1, ...traffic.map(bucket => bucket.requests))
  const hasTraffic = traffic.some(bucket => bucket.requests > 0)
  return <div className={`${panel} space-y-3`}>
    <h3 className="font-semibold">API traffic by minute</h3>
    <p className={`text-xs ${muted}`}>Up to 15 one-minute intervals from this backend process. History resets on restart.</p>
    {!hasTraffic ? <p className={`text-sm ${muted}`}>No API traffic recorded in this window.</p> : <>
      <ol aria-label="API responses by minute" className="grid h-24 grid-cols-[repeat(15,minmax(0,1fr))] items-end gap-1 border-b border-border dark:border-border-dark sm:gap-2">
        {traffic.map((bucket, index) => {
          const label = `${time.format(bucket.startedAt)} · ${bucket.requests} responses · ${bucket.serverErrors} server errors`
          return <li key={bucket.startedAt} title={label} className="flex h-full items-end"
            style={index === 0 ? { gridColumnStart: 16 - traffic.length } : undefined}>
            <span className="sr-only">{label}</span>
            <span aria-hidden="true" className="flex w-full flex-col-reverse overflow-hidden rounded-t bg-accent/60"
              style={{ height: `${bucket.requests / max * 100}%` }}>
              {bucket.serverErrors > 0 && <span className="w-full bg-red-500" style={{ height: `${bucket.serverErrors / bucket.requests * 100}%` }} />}
            </span>
          </li>
        })}
      </ol>
      <div className={`flex flex-wrap justify-between gap-2 text-xs ${muted}`}>
        <span>Peak {max.toLocaleString()} responses per minute</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-red-500" aria-hidden="true" />Server errors</span>
      </div>
    </>}
  </div>
}
