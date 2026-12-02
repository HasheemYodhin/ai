import { expect, test } from '@playwright/test'

const owner = { id: 'owner', name: 'Hannah Owner', email: 'owner@example.test', role: 'admin', createdAt: 1762000000000, updatedAt: 1762000000000 }
const member = { id: 'member', name: 'Casey Member', email: 'member@example.test', role: 'member', createdAt: 1762000000000, updatedAt: 1762000000000 }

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
      return route.fulfill({ json: { accounts: { total: 2, admins: 1, suspended: Number(suspended) }, tasks: [{ status: 'failed', total: 3 }] } })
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
  await expect(page.getByRole('heading', { name: /welcome back|log in|sign in/i })).toBeVisible()
  await page.evaluate(() => localStorage.setItem('dabba-session-token', 'fixture-session'))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Administrator access is required' })).toBeVisible()
  expect(adminRequests).toBe(0)
})
