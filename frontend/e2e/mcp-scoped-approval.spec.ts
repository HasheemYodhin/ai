import { expect, test } from '@playwright/test'
import { openSidebarFor } from './sidebar'

test('a temporary GitHub lookup offers Allow once without changing Deny', async ({ page }) => {
  const tool = 'mcp__GitHub__search_repositories'
  const model = 'nvidia/nemotron-3.5-super-vl-120b-a12b'
  await page.addInitScript(modelId => {
    localStorage.setItem('dabba-session-token', 'test-session')
    localStorage.setItem('dabba-settings', JSON.stringify({
      model: modelId, modelPreference: true, defaultPermissionMode: 'deny', planModeDefault: true,
    }))
  }, model)
  let agentBody: Record<string, unknown> | undefined
  const decisions: unknown[] = []
  await page.route('**/v1/**', route => {
    const url = route.request().url()
    if (url.includes('/identity/me')) {
      return route.fulfill({ json: { id: 'test', name: 'Test Owner', email: 'test@example.com', role: 'admin', createdAt: 0 } })
    }
    if (url.endsWith('/skills')) return route.fulfill({ json: { skills: [] } })
    if (url.endsWith('/v1/agent')) {
      agentBody = route.request().postDataJSON()
      const request = { connector: 'GitHub', tool: 'search_repositories', effect: 'read', arguments: { query: 'repo:github/gitignore' } }
      const events = [
        { type: 'tool_call', content: { name: tool, call_id: 'tool-call', arguments: request } },
        { type: 'approval_required', content: { name: tool, call_id: 'one-use-grant', arguments: request } },
        { type: 'tool_result', content: { tool, call_id: 'tool-call', success: true, output: 'github/gitignore' } },
        { type: 'text', content: 'GitHub returned github/gitignore.' },
        { type: 'done', content: { steps: 1 } },
      ]
      return route.fulfill({ contentType: 'text/event-stream', body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') })
    }
    if (url.endsWith('/v1/agent/approve')) {
      decisions.push(route.request().postDataJSON())
      return route.fulfill({ json: { status: 'ok' } })
    }
    return route.fulfill({ json: [] })
  })

  await page.goto('/')
  const newTemporaryChat = page.getByRole('button', { name: 'New temporary chat, not saved to history' })
  await openSidebarFor(page, newTemporaryChat)
  await newTemporaryChat.click()
  const composer = page.getByPlaceholder('Ask anything…')
  await composer.fill('Use only the GitHub MCP tool `search_repositories` for `repo:github/gitignore`. Do not use web_search or rag_query.')
  await composer.press('Enter')

  const approval = page.getByRole('dialog', { name: 'Approve one connector call?' })
  await expect(approval).toContainText('GitHub · search_repositories')
  await expect(approval).toContainText('repo:github/gitignore')
  expect(decisions).toEqual([])
  expect(agentBody).toMatchObject({
    model, conversation_id: '__temporary__', permission_mode: 'deny', require_mcp_scope: true,
  })
  await approval.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.getByText('GitHub returned github/gitignore.')).toBeVisible()
  expect(decisions).toEqual([{ call_id: 'one-use-grant', approved: true }])
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('dabba-settings') ?? '{}').defaultPermissionMode)).toBe('deny')
})
