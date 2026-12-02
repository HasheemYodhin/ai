import { expect, test } from '@playwright/test'

const owner = { id: 'owner', name: 'Hannah Owner', email: 'owner@example.test', role: 'admin', createdAt: 1762000000000, updatedAt: 1762000000000 }
const member = { id: 'member', name: 'Casey Member', email: 'member@example.test', role: 'member', createdAt: 1762000000000, updatedAt: 1762000000000 }

test('operations and database dashboards show PostgreSQL storage', async ({ page }) => {
  let reachable = true
  let volumeMounted = false
  await page.addInitScript(() => localStorage.setItem('dabba-session-token', 'fixture-session'))
  await page.route('**/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/identity/me')) return route.fulfill({ json: owner })
    if (path.endsWith('/admin/overview')) {
      return route.fulfill({ json: { accounts: { total: 1, admins: 1, suspended: 0 }, activeSessions: 1, tasks: [] } })
    }
    if (path.endsWith('/admin/operations') || path.endsWith('/admin/database')) {
      if (!reachable) return route.fulfill({ status: 503 })
      const database = {
        engine: 'postgresql', status: 'healthy', checkedAt: owner.createdAt,
        databases: [{ label: 'Dabba database', status: 'healthy', connections: 3 }],
        storage: volumeMounted
          ? { source: 'postgres_volume', totalBytes: 16 * 1024 ** 3, usedBytes: 4 * 1024 ** 3, freeBytes: 12 * 1024 ** 3 }
          : { source: 'postgres_budget', totalBytes: 4 * 1024 ** 2, usedBytes: 1024 ** 2, freeBytes: 3 * 1024 ** 2 },
      }
      if (path.endsWith('/admin/database')) return route.fulfill({ json: database })
      return route.fulfill({ json: {
        backend: {
          version: '0.1.0', localModelLoaded: false, uptimeSeconds: 180, requests: 12, serverErrors: 2,
          averageResponseMs: 33.2, traffic: [{ startedAt: owner.createdAt, requests: 12, serverErrors: 2 }],
        },
        database,
      } })
    }
    return route.fulfill({ json: [] })
  })

  await page.goto('/admin')
  await page.getByRole('button', { name: 'Open Operations' }).click()
  await expect(page.getByRole('heading', { name: 'Backend' })).toBeVisible()
  await expect(page.getByText('33.2 ms')).toBeVisible()
  await expect(page.getByRole('list', { name: 'API responses by minute' })).toContainText('12 responses · 2 server errors')
  await expect(page.getByRole('heading', { name: 'PostgreSQL', exact: true })).toBeVisible()
  await expect(page.getByText('Database client connections')).toBeVisible()
  await expect(page.getByRole('meter', { name: 'PostgreSQL storage budget used' })).toBeVisible()
  await expect(page.getByText('3 MiB', { exact: true })).toBeVisible()
  reachable = false
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByRole('alert')).toContainText('could not get a fresh reading')
  await expect(page.getByText('Last reading · v0.1.0', { exact: false })).toBeVisible()
  await expect(page.getByText('Last reading · Healthy')).toBeVisible()
  reachable = true
  volumeMounted = true
  await page.getByRole('button', { name: 'Database', exact: true }).click()
  await expect(page.getByRole('meter', { name: 'PostgreSQL disk space used' })).toBeVisible()
  await expect(page.getByText('12 GiB', { exact: true })).toBeVisible()
})

test('database monitoring refreshes and labels an old reading when the API fails', async ({ page }) => {
  let probes = 0
  let reachable = true
  await page.addInitScript(() => localStorage.setItem('dabba-session-token', 'fixture-session'))
  await page.clock.install()
  await page.route('**/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/identity/me')) return route.fulfill({ json: owner })
    if (path.endsWith('/admin/overview')) {
      return route.fulfill({ json: { accounts: { total: 1, admins: 1, suspended: 0 }, activeSessions: 1, tasks: [] } })
    }
    if (path.endsWith('/admin/database')) {
      probes++
      if (!reachable) return route.fulfill({ status: 503, json: { detail: 'internal fixture error' } })
      return route.fulfill({ json: {
        engine: 'sqlite', status: 'healthy', checkedAt: 1762000000000,
        databases: [{ label: 'Platform', status: 'healthy', latencyMs: 1.5, sizeBytes: 1024, journalMode: 'wal' }],
        storage: { totalBytes: 1024 ** 3, freeBytes: 512 * 1024 ** 2 },
      } })
    }
    return route.fulfill({ json: [] })
  })

  await page.goto('/admin')
  await page.getByRole('button', { name: 'Database', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'SQLite' })).toBeVisible()
  await expect(page.getByText('1.5 ms', { exact: true })).toBeVisible()
  await expect(page.getByRole('meter', { name: 'Platform storage used' })).toBeVisible()
  const initialProbes = probes
  reachable = false
  await page.clock.fastForward(30_000)
  await expect(page.getByRole('alert')).toContainText('could not get a fresh reading')
  await expect(page.getByText('Last reading · Healthy')).toBeVisible()
  reachable = true
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(page.getByText('Last reading · Healthy')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(probes).toBe(initialProbes + 2)
})

test('administrator opens the site, searches accounts and confirms a suspension', async ({ page }) => {
  let suspended = false
  let mutations = 0
  await page.addInitScript(() => localStorage.setItem('dabba-session-token', 'fixture-session'))
  await page.route('**/v1/**', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.endsWith('/identity/me')) return route.fulfill({ json: owner })
    if (path.endsWith('/identity/me/photo')) return route.fulfill({ status: 204 })
    if (path.endsWith('/admin/overview')) {
      return route.fulfill({ json: { accounts: { total: 2, admins: 1, suspended: Number(suspended) }, activeSessions: 1, tasks: [{ status: 'failed', total: 3 }] } })
    }
    if (path.endsWith('/admin/accounts')) {
      const accounts = url.searchParams.get('search') ? [{ ...member, disabled: suspended }] : [{ ...owner, disabled: false }, { ...member, disabled: suspended }]
      return route.fulfill({ json: { accounts, hasMore: false } })
    }
    if (path.endsWith('/admin/accounts/member')) {
      mutations++
      expect(route.request().method()).toBe('PATCH')
      expect(route.request().postDataJSON()).toEqual({ action: 'suspend' })
      suspended = true
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith('/admin/activity')) {
      return route.fulfill({ json: { events: [{ id: 1, action: 'admin.suspend', actor: owner.email, target: member.email, createdAt: member.createdAt }], hasMore: false } })
    }
    return route.fulfill({ json: [] })
  })

  await page.goto('/')
  const accountMenu = page.getByRole('button', { name: 'Account menu for Hannah Owner' })
  const sidebar = page.getByTitle('Open sidebar (Ctrl+B)')
  await expect(sidebar.or(accountMenu).filter({ visible: true })).toBeVisible()
  if (await sidebar.isVisible()) await sidebar.click()
  await accountMenu.click()
  await page.getByRole('button', { name: 'Admin site', exact: true }).click()
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByText('Active administrators')).toBeVisible()
  await expect(page.getByText('failed', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Manage accounts' }).click()
  await expect(page.getByText(owner.email)).toBeVisible()
  await page.getByRole('textbox', { name: 'Search accounts' }).fill('member@example.test')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByText(owner.email)).toHaveCount(0)
  await page.getByRole('button', { name: 'Suspend account' }).click()
  const confirmation = page.getByRole('dialog', { name: 'Suspend account?' })
  await expect(confirmation).toContainText(member.email)
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  expect(mutations).toBe(0)
  await page.getByRole('button', { name: 'Suspend account' }).click()
  await confirmation.getByRole('button', { name: 'Suspend account' }).click()
  await expect(page.getByRole('button', { name: 'Reactivate account' })).toBeVisible()
  expect(mutations).toBe(1)
  await page.getByRole('button', { name: 'Audit log' }).click()
  await expect(page.getByText('Suspended account', { exact: true })).toBeVisible()
  await expect(page.getByText(/By owner@example\.test/)).toContainText(member.email)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to workspace' }).click()
  await expect(page).toHaveURL(/\/$/)
})

test('direct admin URL requires a signed-in administrator', async ({ page }) => {
  let adminRequests = 0
  await page.route('**/v1/**', async route => {
    if (route.request().url().includes('/platform/admin/')) adminRequests++
    if (route.request().url().includes('/identity/me?')) return route.fulfill({ json: member })
    return route.fulfill({ json: [] })
  })
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Admin sign-in' })).toBeVisible()
  await page.evaluate(() => localStorage.setItem('dabba-session-token', 'fixture-session'))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Administrator access is required' })).toBeVisible()
  await page.getByRole('button', { name: 'Switch to an administrator account' }).click()
  await expect(page.getByRole('heading', { name: 'Admin sign-in' })).toBeVisible()
  expect(adminRequests).toBe(0)
})

test('admin signs in, revokes a session, monitors tasks and returns to sign-in', async ({ page }) => {
  let active = true
  await page.route('**/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (path.endsWith('/admin/login')) {
      if (request.postDataJSON().email !== owner.email) return route.fulfill({ status: 401, json: { error: { message: 'Invalid administrator email or password' } } })
      return route.fulfill({ json: { user: owner, token: 'admin-fixture-session' } })
    }
    if (path.endsWith('/admin/overview')) {
      return route.fulfill({ json: { accounts: { total: 2, admins: 1, suspended: 0 }, activeSessions: Number(active), tasks: [] } })
    }
    if (path.endsWith('/admin/sessions')) {
      return route.fulfill({ json: {
        sessions: active ? [{ id: 'member-session', userId: member.id, email: member.email, createdAt: 1762000000000, lastSeenAt: 1762000100000, expiresAt: 1763000000000 }] : [],
        hasMore: false,
      } })
    }
    if (path.endsWith('/admin/sessions/member-session')) {
      expect(request.method()).toBe('DELETE')
      active = false
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith('/admin/tasks')) {
      return route.fulfill({ json: {
        tasks: url.searchParams.get('status') === 'failed' ? [] : [{ id: 'task-1', kind: 'cowork_agent', status: 'running', progress: 0.4, owner: member.email, createdAt: 1762000000000, updatedAt: 1762000100000 }],
        hasMore: false,
      } })
    }
    if (path.endsWith('/identity/me/photo')) return route.fulfill({ status: 204 })
    return route.fulfill({ json: [] })
  })

  await page.goto('/admin/login')
  const signIn = page.getByRole('button', { name: 'Sign in as administrator' })
  await page.getByLabel('Email', { exact: true }).fill(member.email)
  await page.getByLabel('Password', { exact: true }).fill('fixture-password')
  await signIn.click()
  await expect(page.getByRole('alert')).toContainText('Invalid administrator email or password')
  await page.getByLabel('Email', { exact: true }).fill(owner.email)
  await signIn.click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page).toHaveURL(/\/admin$/)
  await page.getByRole('button', { name: 'Sessions', exact: true }).click()
  await page.getByRole('button', { name: 'Revoke session' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke session' }).click()
  await expect(page.getByText('No active sessions on this page.')).toBeVisible()
  await page.getByRole('button', { name: 'Task monitor', exact: true }).click()
  await expect(page.getByText('40% complete')).toBeVisible()
  await page.getByLabel('Task status').selectOption('failed')
  await expect(page.getByText('No tasks match the selected status.')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Admin sign-in' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('dabba-session-token'))).toBeNull()
})
