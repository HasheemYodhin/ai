import { expect, test } from '@playwright/test'

test('a saved GitHub connector can retry startup and test the initialized session', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dabba-session-token', 'test-session'))
  let initialized = false
  let pinged = false
  await page.route('**/v1/**', route => {
    const url = route.request().url()
    if (url.includes('/identity/me')) {
      return route.fulfill({ json: { id: 'test', name: 'Test User', email: 'test@example.com', role: 'admin', createdAt: 0 } })
    }
    if (url.endsWith('/mcp/status')) {
      return route.fulfill({ json: { servers: [{
        name: 'GitHub', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'],
        connected: initialized, processRunning: initialized, sessionInitialized: initialized,
        authenticationStatus: 'configured',
        credentialFields: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
        failureStage: initialized ? null : 'launch',
        message: initialized ? null : 'Could not launch the connector.',
        tools: initialized ? ['get_file_contents'] : [],
        toolEffects: initialized ? { get_file_contents: 'read' } : {},
      }] } })
    }
    if (url.endsWith('/mcp/reconnect')) {
      expect(route.request().postDataJSON()).toEqual({ name: 'GitHub' })
      initialized = true
      return route.fulfill({ json: { connected: true } })
    }
    if (url.endsWith('/mcp/test')) {
      pinged = true
      return route.fulfill({ json: { verifiedAt: Date.now() } })
    }
    if (url.endsWith('/skills')) return route.fulfill({ json: { skills: [] } })
    return route.fulfill({ json: [] })
  })

  await page.goto('/connectors')
  await expect(page.getByRole('heading', { name: 'Saved connectors' })).toBeVisible()
  await expect(page.getByText(/Failed · 0 tools discovered/)).toBeVisible()
  await expect(page.getByText('Could not launch the connector.', { exact: true })).toBeVisible()

  const sidebar = page.getByTitle('Open sidebar (Ctrl+B)')
  if (await sidebar.isVisible()) await sidebar.click()
  await page.getByRole('button', { name: /Test User/ }).first().click()
  await page.getByText('Settings', { exact: true }).first().click()
  const navigation = page.getByRole('button', { name: 'Open settings navigation' })
  if (await navigation.isVisible()) await navigation.click()
  await page.getByRole('button', { name: 'Tools (MCP)', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings.getByRole('button', { name: 'Test connection' })).toBeDisabled()
  await settings.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(settings.getByText('get_file_contents', { exact: true })).toBeVisible()
  await settings.getByRole('button', { name: 'Test connection' }).click()
  await expect(settings.getByRole('status').filter({ hasText: 'MCP session responded' })).toBeVisible()
  expect(pinged).toBe(true)
  await settings.getByRole('button', { name: 'Replace credentials' }).click()
  await expect(settings.getByLabel('GITHUB_PERSONAL_ACCESS_TOKEN')).toHaveAttribute('type', 'password')
  await expect(settings.getByLabel('GITHUB_PERSONAL_ACCESS_TOKEN')).toHaveValue('')

  await page.goto('/tools')
  await expect(page.getByText(/Ready · 1 tools discovered/)).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'get_file_contents' })).toContainText('Read')

  await page.goto('/')
  await page.getByRole('button', { name: 'Add photos, files, and more' }).click()
  const menu = page.getByRole('dialog', { name: 'Add photos, files, and more' })
  await menu.getByRole('button', { name: 'Connectors', exact: true }).click()
  await expect(menu.getByText(/Ready · 1 tools/)).toBeVisible()
})
