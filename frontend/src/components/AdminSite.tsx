import { useEffect, useRef, useState } from 'react'
import { Activity, ArrowLeft, CalendarClock, ChevronLeft, ChevronRight, ClipboardList, Database, HeartPulse, KeyRound, LayoutDashboard, LogOut, Plug, RefreshCw, Search, ShieldCheck, UserRound, Users } from 'lucide-react'
import { DatabaseMonitor } from '@/components/DatabaseMonitor'
import { OperationsDashboard } from '@/components/OperationsDashboard'
import { PlatformHealth, Providers, ScheduledJobs } from '@/components/AdminModules'
import { apiClient, HttpResponseError, type AdminAccount, type AdminAction, type AdminEvent, type AdminOverview, type AdminProvider, type AdminSchedule, type AdminSession, type AdminTask } from '@/api/client'
import { AccountAvatar } from '@/components/AccountAvatar'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

const sections = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'operations', label: 'Operations', icon: Activity },
  { id: 'accounts', label: 'Accounts', icon: Users },
  { id: 'sessions', label: 'Sessions', icon: KeyRound },
  { id: 'tasks', label: 'Task monitor', icon: Activity },
  { id: 'database', label: 'Database', icon: Database },
  { id: 'providers', label: 'Providers', icon: Plug },
  { id: 'schedules', label: 'Scheduled jobs', icon: CalendarClock },
  { id: 'health', label: 'Platform health', icon: HeartPulse },
  { id: 'activity', label: 'Audit log', icon: ClipboardList },
] as const
type Section = typeof sections[number]['id']
const isMonitor = (section: Section) => section === 'database' || section === 'operations' || section === 'health'
type Data =
  | { section: 'overview'; overview: AdminOverview }
  | { section: 'accounts'; accounts: AdminAccount[]; hasMore: boolean }
  | { section: 'sessions'; sessions: AdminSession[]; hasMore: boolean }
  | { section: 'tasks'; tasks: AdminTask[]; hasMore: boolean }
  | { section: 'providers'; providers: AdminProvider[]; hasMore: boolean }
  | { section: 'schedules'; schedules: AdminSchedule[]; hasMore: boolean }
  | { section: 'activity'; events: AdminEvent[]; hasMore: boolean }

const PAGE_SIZE = 25
const TASK_STATUSES = ['queued', 'planning', 'running', 'waiting_for_approval', 'retrying', 'completed', 'failed', 'cancelled']
type Pending = { action: AdminAction; account: AdminAccount } | { action: 'revoke_session'; session: AdminSession }
const accessActions: Record<Pending['action'], { label: string; event: string; detail: string }> = {
  promote: { label: 'Make administrator', event: 'Granted administrator access', detail: 'This account will gain access to account management and restricted workspace tools, including command execution.' },
  demote: { label: 'Make member', event: 'Changed role to member', detail: 'This account will lose access to administration and restricted workspace tools.' },
  suspend: { label: 'Suspend account', event: 'Suspended account', detail: 'This account will be signed out and cannot sign in until reactivated.' },
  reactivate: { label: 'Reactivate account', event: 'Reactivated account', detail: 'This account will be able to sign in again with its existing role.' },
  revoke_session: { label: 'Revoke session', event: 'Revoked session', detail: 'This signs the account out of the selected session. The account and its other sessions stay active.' },
}

const button = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-tertiary disabled:opacity-40 dark:border-border-dark dark:hover:bg-surface-dark-tertiary'
const muted = 'text-text-secondary dark:text-text-dark-secondary'
const panel = 'rounded-2xl border border-border bg-surface dark:border-border-dark dark:bg-surface-dark-secondary'
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const formatLabel = (value: string) => value.replace(/_/g, ' ')

export function AdminSite({ onBack, onOpenTasks, onOpenConnectors }: {
  onBack: () => void
  onOpenTasks: () => void
  onOpenConnectors: () => void
}) {
  const { currentUser, photoUrl, logout } = useAuth()
  const [section, setSection] = useState<Section>('overview')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [taskStatus, setTaskStatus] = useState('')
  const [offset, setOffset] = useState(0)
  const [revision, refresh] = useState(0)
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (isMonitor(section)) return
    const controller = new AbortController()
    const signal = controller.signal
    const load = async (): Promise<Data> => {
      if (section === 'accounts') return { section, ...await apiClient.adminAccounts(search, offset, signal) }
      if (section === 'sessions') return { section, ...await apiClient.adminSessions(offset, signal) }
      if (section === 'tasks') return { section, ...await apiClient.adminTasks(taskStatus, offset, signal) }
      if (section === 'providers') return { section, ...await apiClient.adminProviders(offset, signal) }
      if (section === 'schedules') return { section, ...await apiClient.adminSchedules(offset, signal) }
      if (section === 'activity') return { section, ...await apiClient.adminActivity(offset, signal) }
      return { section, overview: await apiClient.adminOverview(signal) }
    }
    setLoading(true)
    setError('')
    void load().then(result => {
      if (!signal.aborted) setData(result)
    }).catch(error => {
      if (signal.aborted) return
      if (error instanceof HttpResponseError && error.status === 401) logout()
      else setError(error instanceof Error ? error.message : 'Could not load administration data')
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [section, search, taskStatus, offset, revision, logout])

  useEffect(() => {
    const node = dialog.current
    if (pending && node && !node.open) node.showModal()
  }, [pending])

  const closeConfirmation = () => {
    dialog.current?.close()
    setPending(null)
  }

  const confirm = async () => {
    if (!pending || saving) return
    setSaving(true)
    setActionError('')
    try {
      if (pending.action === 'revoke_session') await apiClient.revokeAdminSession(pending.session.id)
      else await apiClient.changeAccountAccess(pending.account.id, pending.action)
      setStatus(`${accessActions[pending.action].event} for ${'session' in pending ? pending.session.email : pending.account.email}.`)
      closeConfirmation()
      refresh(value => value + 1)
    } catch (error) {
      if (error instanceof HttpResponseError && error.status === 401) logout()
      else setActionError(error instanceof Error ? error.message : 'Could not update access')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-surface-secondary text-text-primary dark:bg-surface-dark dark:text-text-dark-primary">
      <header className="border-b border-border bg-surface dark:border-border-dark dark:bg-surface-dark-secondary">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-7 w-7 text-accent" aria-hidden="true" />
            <p className="text-lg font-semibold">Dabba Admin</p>
            {currentUser && <AccountAvatar name={currentUser.name} id={currentUser.id} color={currentUser.avatarColor} photo={photoUrl} className="h-7 w-7 text-xs" />}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to workspace</button>
            <button type="button" className={button} onClick={logout}><LogOut className="h-4 w-4" aria-hidden="true" /> Sign out</button>
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-7xl gap-5 px-4 py-5 sm:px-8 sm:py-8 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="Administration" className="flex flex-wrap content-start gap-1 lg:flex-col">
          {sections.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} aria-current={section === id ? 'page' : undefined}
              onClick={() => { setSection(id); setOffset(0); setStatus('') }}
              className={cn('inline-flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium', section === id
                ? 'bg-accent/10 text-accent' : `${muted} hover:bg-surface-tertiary dark:hover:bg-surface-dark-tertiary`)}>
              <Icon className="h-4 w-4" aria-hidden="true" />{label}
            </button>
          ))}
        </nav>
        <main className="min-w-0 space-y-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{sections.find(item => item.id === section)?.label}</h1>
            <p className={`mt-1 text-sm ${muted}`}>{{
              overview: 'Monitor this Dabba installation and open workspace tools.',
              operations: 'View backend traffic and database health together.',
              accounts: 'Find accounts and manage their access to this installation.',
              sessions: 'Review active sessions and sign out a selected session for another account.',
              tasks: 'Monitor background tasks across this installation.',
              database: 'Check the database used by this Dabba installation.',
              providers: 'Review model-provider activity observed by Dabba.',
              schedules: 'Review scheduled skills and Cowork jobs across this installation.',
              health: 'Check the database, scheduler, and background workers.',
              activity: 'Review administrator sign-ins and changes to account access.',
            }[section]}</p>
          </div>
          {section === 'database' && <DatabaseMonitor />}
          {section === 'operations' && <OperationsDashboard />}
          {section === 'health' && <PlatformHealth />}
          {section === 'accounts' && <form className="flex max-w-lg flex-wrap gap-2" onSubmit={event => {
            event.preventDefault()
            setSearch(input.trim())
            setOffset(0)
          }}>
            <label className={`flex min-w-0 flex-1 items-center gap-2 px-3 ${panel}`}>
              <Search className={`h-4 w-4 shrink-0 ${muted}`} aria-hidden="true" />
              <input aria-label="Search accounts" className="min-w-0 flex-1 bg-transparent py-2.5 text-sm" placeholder="Search name or email" maxLength={120} value={input} onChange={event => setInput(event.currentTarget.value)} />
            </label>
            <button className={button} type="submit">Search</button>
            {search && <button className={button} type="button" onClick={() => { setInput(''); setSearch(''); setOffset(0) }}>Clear</button>}
          </form>}
          {(section === 'tasks' || section === 'sessions' || section === 'providers' || section === 'schedules') && <div className="flex flex-wrap items-center gap-3">
            {section === 'tasks' && <label className="flex flex-wrap items-center gap-2 text-sm">
              Task status
              <select value={taskStatus} className={`${button} bg-surface dark:bg-surface-dark-secondary`} onChange={event => {
                setTaskStatus(event.currentTarget.value)
                setOffset(0)
              }}>
                <option value="">All statuses</option>
                {TASK_STATUSES.map(value => <option key={value} value={value}>{formatLabel(value)}</option>)}
              </select>
            </label>}
            <button type="button" className={button} onClick={() => refresh(value => value + 1)}><RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh</button>
          </div>}
          {status && <p role="status" className="text-sm text-accent">{status}</p>}
          {!isMonitor(section) && loading && <p role="status" className={`text-sm ${muted}`}>Loading {section === 'activity' ? 'audit log' : section}…</p>}
          {!isMonitor(section) && !loading && error && <div role="alert" className={`${panel} space-y-3 p-4`}><p className="text-sm">{error}</p><button className={button} onClick={() => refresh(value => value + 1)}>Retry</button></div>}
          {!loading && !error && data?.section === section && (
            data.section === 'overview'
              ? <Overview data={data.overview} onOpenTasks={onOpenTasks} onOpenConnectors={onOpenConnectors} onOpenAccounts={() => setSection('accounts')} onMonitorTasks={() => setSection('tasks')} onOpenOperations={() => setSection('operations')} />
              : <>
                  {data.section === 'accounts' && <Accounts accounts={data.accounts} currentUserId={currentUser?.id} onAction={(account, action) => { setActionError(''); setPending({ account, action }) }} />}
                  {data.section === 'activity' && <AuditLog events={data.events} />}
                  {data.section === 'sessions' && <Sessions sessions={data.sessions} currentUserId={currentUser?.id}
                    onRevoke={session => { setActionError(''); setPending({ action: 'revoke_session', session }) }} />}
                  {data.section === 'tasks' && <Tasks tasks={data.tasks} />}
                  {data.section === 'providers' && <Providers providers={data.providers} />}
                  {data.section === 'schedules' && <ScheduledJobs schedules={data.schedules} />}
                  {(offset > 0 || data.hasMore) && <div className="flex items-center gap-3">
                    <button className={button} disabled={!offset} onClick={() => setOffset(value => value - PAGE_SIZE)}><ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous</button>
                    <span className={`text-sm ${muted}`}>Page {offset / PAGE_SIZE + 1}</span>
                    <button className={button} disabled={!data.hasMore} onClick={() => setOffset(value => value + PAGE_SIZE)}>Next <ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
                  </div>}
                </>
          )}
        </main>
      </div>
      {pending && <dialog ref={dialog} aria-labelledby="access-confirmation-title" onCancel={event => { event.preventDefault(); if (!saving) closeConfirmation() }}
        className={`${panel} m-auto w-11/12 max-w-md space-y-4 p-5 text-inherit shadow-lg backdrop:bg-black/50 dark:text-text-dark-primary`}>
        <h2 id="access-confirmation-title" className="text-lg font-semibold">{accessActions[pending.action].label}?</h2>
        <p className="break-all text-sm font-medium">{'session' in pending ? pending.session.email : pending.account.email}</p>
        <p className={`text-sm ${muted}`}>{accessActions[pending.action].detail}{pending.action !== 'revoke_session' && ' Existing sessions will be revoked.'}</p>
        {actionError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{actionError}</p>}
        <div className="flex justify-end gap-2">
          <button autoFocus className={button} disabled={saving} onClick={closeConfirmation}>Cancel</button>
          <button className={`${button} border-transparent bg-accent text-white hover:bg-accent-hover dark:border-transparent dark:hover:bg-accent-hover`}
            disabled={saving} onClick={() => void confirm()}>{saving ? 'Saving…' : accessActions[pending.action].label}</button>
        </div>
      </dialog>}
    </div>
  )
}

function Overview({ data, onOpenTasks, onOpenConnectors, onOpenAccounts, onMonitorTasks, onOpenOperations }: {
  data: AdminOverview
  onOpenTasks: () => void
  onOpenConnectors: () => void
  onOpenAccounts: () => void
  onMonitorTasks: () => void
  onOpenOperations: () => void
}) {
  const stats = [
    { label: 'Total accounts', value: data.accounts.total, icon: Users },
    { label: 'Active administrators', value: data.accounts.admins, icon: ShieldCheck },
    { label: 'Suspended accounts', value: data.accounts.suspended, icon: UserRound },
    { label: 'Active sessions', value: data.activeSessions, icon: KeyRound },
  ]
  return <>
    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {stats.map(({ label, value, icon: Icon }) => <div key={label} className={`${panel} p-4`}>
        <dt className={`flex items-center gap-2 text-sm ${muted}`}><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}</dt>
        <dd className="mt-2 text-3xl font-semibold tabular-nums">{value.toLocaleString()}</dd>
      </div>)}
    </dl>
    <section className={`${panel} space-y-4 p-4 sm:p-5`}>
      <h2 className="flex items-center gap-2 text-base font-semibold"><Activity className="h-4 w-4 text-accent" aria-hidden="true" /> Background task counts</h2>
      {data.tasks.length ? <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {data.tasks.map(task => <div key={task.status} className="rounded-lg bg-surface-secondary p-3 dark:bg-surface-dark-tertiary">
          <dt className={`text-xs capitalize ${muted}`}>{task.status.replace(/_/g, ' ')}</dt>
          <dd className="text-lg font-semibold tabular-nums">{task.total.toLocaleString()}</dd>
        </div>)}
      </dl> : <p className={`text-sm ${muted}`}>No background tasks yet.</p>}
      <button className={button} onClick={onMonitorTasks}>Open task monitor</button>
    </section>
    <div className="flex flex-wrap gap-2">
      <button className={button} onClick={onOpenOperations}><Activity className="h-4 w-4" aria-hidden="true" /> Open Operations</button>
      <button className={button} onClick={onOpenAccounts}><Users className="h-4 w-4" aria-hidden="true" /> Manage accounts</button>
      <button className={button} onClick={onOpenTasks}><ClipboardList className="h-4 w-4" aria-hidden="true" /> My Task Center</button>
      <button className={button} onClick={onOpenConnectors}><Plug className="h-4 w-4" aria-hidden="true" /> My connectors</button>
    </div>
  </>
}

function Accounts({ accounts, currentUserId, onAction }: {
  accounts: AdminAccount[]
  currentUserId?: string
  onAction: (account: AdminAccount, action: AdminAction) => void
}) {
  if (!accounts.length) return <p className={`${panel} p-4 text-sm ${muted}`}>No accounts match your search.</p>
  return <ul className={`${panel} divide-y divide-border dark:divide-border-dark`}>
    {accounts.map(account => {
      const current = account.id === currentUserId
      return <li key={account.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="flex min-w-0 items-center gap-3">
          <AccountAvatar name={account.name} id={account.id} className="h-9 w-9 text-xs" />
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold">{account.name}{current && <span className={`ml-2 text-xs font-normal ${muted}`}>(you)</span>}</p>
            <p className={`break-all text-xs ${muted}`}>{account.email}</p>
            <p className={`mt-1 text-xs ${muted}`}>{account.role === 'admin' ? 'Administrator' : 'Member'} · {account.disabled ? 'Suspended' : 'Active'} · Joined {date.format(account.createdAt)}</p>
          </div>
        </div>
        {!current && <div className="flex flex-wrap gap-2">
          {!account.disabled && <button className={button} onClick={() => onAction(account, account.role === 'admin' ? 'demote' : 'promote')}>
            {accessActions[account.role === 'admin' ? 'demote' : 'promote'].label}
          </button>}
          <button className={button} onClick={() => onAction(account, account.disabled ? 'reactivate' : 'suspend')}>
            {accessActions[account.disabled ? 'reactivate' : 'suspend'].label}
          </button>
        </div>}
      </li>
    })}
  </ul>
}

function Sessions({ sessions, currentUserId, onRevoke }: {
  sessions: AdminSession[]
  currentUserId?: string
  onRevoke: (session: AdminSession) => void
}) {
  if (!sessions.length) return <p className={`${panel} p-4 text-sm ${muted}`}>No active sessions on this page.</p>
  return <ul className={`${panel} divide-y divide-border dark:divide-border-dark`}>
    {sessions.map(session => <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <p className="break-all text-sm font-medium">{session.email}</p>
        <p className={`mt-1 text-xs ${muted}`}>Signed in {dateTime.format(session.createdAt)}</p>
      </div>
      <dl className={`flex flex-wrap gap-x-5 gap-y-2 text-xs ${muted}`}>
        <div><dt className="font-semibold">Last seen</dt><dd>{dateTime.format(session.lastSeenAt)}</dd></div>
        <div><dt className="font-semibold">Expires</dt><dd>{dateTime.format(session.expiresAt)}</dd></div>
      </dl>
      {session.userId === currentUserId
        ? <span className={`text-xs ${muted}`}>Your account</span>
        : <button className={button} onClick={() => onRevoke(session)}>Revoke session</button>}
    </li>)}
  </ul>
}

function Tasks({ tasks }: { tasks: AdminTask[] }) {
  if (!tasks.length) return <p className={`${panel} p-4 text-sm ${muted}`}>No tasks match the selected status.</p>
  return <ul className={`${panel} divide-y divide-border dark:divide-border-dark`}>
    {tasks.map(task => <li key={task.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="break-words text-sm font-semibold capitalize">{formatLabel(task.kind)}</p>
        <p className={`break-all text-xs ${muted}`}>{task.owner ?? 'System task or unavailable account'}</p>
        <p className={`mt-1 break-all font-mono text-xs ${muted}`}>{task.id}</p>
      </div>
      <div>
        <p className="text-sm font-medium capitalize">{formatLabel(task.status)}</p>
        <p className={`text-xs ${muted}`}>{Math.round(task.progress * 100)}% complete</p>
      </div>
      <dl className={`space-y-1 text-xs ${muted}`}>
        <div><dt className="inline font-semibold">Created </dt><dd className="inline">{dateTime.format(task.createdAt)}</dd></div>
        <div><dt className="inline font-semibold">Updated </dt><dd className="inline">{dateTime.format(task.updatedAt)}</dd></div>
      </dl>
    </li>)}
  </ul>
}

function AuditLog({ events }: { events: AdminEvent[] }) {
  if (!events.length) return <p className={`${panel} p-4 text-sm ${muted}`}>No administrator activity has been recorded.</p>
  return <ul className={`${panel} divide-y divide-border dark:divide-border-dark`}>
    {events.map(event => <li key={event.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 p-4 text-sm">
      <div className="min-w-0">
        <p className="font-medium">{event.action === 'admin.login' ? 'Administrator signed in' : accessActions[event.action.slice(6) as Pending['action']].event}</p>
        <p className={`break-all text-xs ${muted}`}>By {event.actor ?? 'unknown administrator'}{event.target && ` · Account ${event.target}`}</p>
      </div>
      <time dateTime={new Date(event.createdAt).toISOString()} className={`text-xs ${muted}`}>{dateTime.format(event.createdAt)}</time>
    </li>)}
  </ul>
}
