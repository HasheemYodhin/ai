import { apiClient, type AdminProvider, type AdminSchedule } from '@/api/client'
import { MonitorFrame } from '@/components/DatabaseMonitor'
import { useMonitor } from '@/hooks/useMonitor'

const panel = 'rounded-2xl border border-border bg-surface dark:border-border-dark dark:bg-surface-dark-secondary'
const muted = 'text-text-secondary dark:text-text-dark-secondary'
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const label = (value: string) => value.replace(/_/g, ' ')
const loadHealth = (signal: AbortSignal) => apiClient.adminHealth(signal)

export function Providers({ providers }: { providers: AdminProvider[] }) {
  if (!providers.length) return <p className={`${panel} p-4 text-sm ${muted}`}>No model-provider activity has been recorded yet.</p>
  return <ul className={`${panel} divide-y divide-border dark:divide-border-dark`}>
    {providers.map(item => <li key={JSON.stringify([item.provider, item.model])} className="grid gap-3 p-4 sm:grid-cols-2">
      <div className="min-w-0">
        <p className="break-all text-sm font-semibold">{item.model}</p>
        <p className={`text-xs ${muted}`}>{item.provider}</p>
      </div>
      <div className="text-sm">
        <p className="font-medium capitalize">{label(item.state)}</p>
        <p className={`text-xs ${muted}`}>{item.successes} succeeded · {item.failures} failed{item.latencyMs == null ? '' : ` · ${item.latencyMs} ms`}</p>
        {item.blockedUntil != null && item.blockedUntil > Date.now() && <p className={`text-xs ${muted}`}>Blocked until {dateTime.format(item.blockedUntil)}</p>}
        <p className={`text-xs ${muted}`}>Updated {dateTime.format(item.updatedAt)}</p>
      </div>
    </li>)}
  </ul>
}

export function ScheduledJobs({ schedules }: { schedules: AdminSchedule[] }) {
  if (!schedules.length) return <p className={`${panel} p-4 text-sm ${muted}`}>No scheduled jobs yet.</p>
  return <ul className={`${panel} divide-y divide-border dark:divide-border-dark`}>
    {schedules.map(job => {
      const localTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: job.timeZone })
      return <li key={`${job.kind}:${job.id}`} className="grid gap-3 p-4 sm:grid-cols-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold">{job.name}</p>
          <p className={`break-all text-xs ${muted}`}>{job.kind === 'skill' ? 'Scheduled skill' : 'Cowork'} · {job.owner ?? 'Unavailable account'}</p>
          <p className={`text-xs capitalize ${muted}`}>{label(job.cadence)} · {job.enabled ? 'Enabled' : 'Paused'}</p>
        </div>
        <dl className="space-y-1 text-xs">
          <div><dt className={`inline font-medium ${muted}`}>Next run </dt><dd className="inline">{job.enabled && job.nextRunAt != null ? `${localTime.format(job.nextRunAt)} (${job.timeZone})` : 'None scheduled'}</dd></div>
          <div><dt className={`inline font-medium ${muted}`}>Last run </dt><dd className="inline">{job.lastRunAt == null ? 'No history' : `${localTime.format(job.lastRunAt)} (${job.timeZone})`}{job.lastStatus ? ` · ${label(job.lastStatus)}` : ''}</dd></div>
        </dl>
      </li>
    })}
  </ul>
}

export function PlatformHealth() {
  const { snapshot, stale, loading, refresh } = useMonitor(loadHealth)
  return <MonitorFrame label="Platform health check" stale={stale} loading={loading} refresh={refresh}>
    {snapshot && <>
      <p className={`text-xs ${muted}`}>{stale ? 'Last reading' : 'Checked'} {dateTime.format(snapshot.checkedAt)}</p>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div className={`${panel} p-4`}><dt className={`text-sm ${muted}`}>API</dt><dd className="font-semibold">{stale ? 'Last seen responding' : 'Responding'} · v{snapshot.version}</dd></div>
        <div className={`${panel} p-4`}><dt className={`text-sm ${muted}`}>{snapshot.database.engine === 'sqlite' ? 'SQLite' : 'PostgreSQL'}</dt><dd className="font-semibold capitalize">{label(snapshot.database.status)}</dd></div>
        <div className={`${panel} p-4`}><dt className={`text-sm ${muted}`}>Scheduler</dt><dd className="font-semibold capitalize">{snapshot.scheduler.status}</dd>
          <dd className={`text-xs ${muted}`}>{snapshot.backgroundTasks} active background jobs</dd>
          {snapshot.scheduler.checkedAt != null && <dd className={`text-xs ${muted}`}>Last cycle {dateTime.format(snapshot.scheduler.checkedAt)}</dd>}
        </div>
      </dl>
    </>}
  </MonitorFrame>
}
