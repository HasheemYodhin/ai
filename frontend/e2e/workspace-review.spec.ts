import { expect, test, type Page } from '@playwright/test'

const models = [
  { id: 'bolt', name: 'Nemotron Bolt', provider: 'nvidia', tier: 'low', description: 'Text model', has_key: true, readiness: 'ready' },
  { id: 'lightning', name: 'Nemotron Lightning', provider: 'nvidia', tier: 'medium', description: 'Text model', has_key: true, readiness: 'temporarily_unavailable' },
]

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem('dabba-session-token', 'test-session'))
  await page.route('**/v1/**', async route => {
    const url = route.request().url()
    if (url.includes('/identity/me')) {
      return route.fulfill({ json: { id: 'u1', name: 'Demo User', email: 'demo@example.com', role: 'admin', createdAt: 0 } })
    }
    if (url.endsWith('/v1/agent/models')) {
      return route.fulfill({ json: { models, defaultModel: 'bolt', current: 'dabba', effort: 'medium' } })
    }
    if (url.endsWith('/cowork/items')) return route.fulfill({ json: { items: [] } })
    if (url.endsWith('/scheduled-skills')) return route.fulfill({ json: { schedules: [] } })
    if (url.endsWith('/scheduled-skills/runs')) return route.fulfill({ json: { runs: [] } })
    if (url.endsWith('/scheduled-skills/next-run')) {
      return route.fulfill({ json: { nextRunAt: Date.parse('2026-12-07T03:30:00Z') } })
    }
    if (url.endsWith('/skills')) return route.fulfill({ json: { skills: [] } })
    return route.fulfill({ json: [] })
  })
}

test('opens the Cowork board and renders named results in Task Center', async ({ page }) => {
  await signIn(page)
  await page.goto('/cowork')
  await page.getByRole('button', { name: 'Task board', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Task board' })).toBeVisible()
  await expect(page.getByText('No Cowork tasks yet.', { exact: false })).toBeVisible()

  await page.route('**/v1/platform/tasks', route => route.fulfill({ json: { tasks: [
    { id: 'raw-task-id', kind: 'cowork_agent', status: 'completed', request: { title: 'Summarize weekly notes' }, result: { content: 'Dashboard prototype completed.' }, createdAt: 1 },
    { id: 'failed-task', kind: 'cowork_agent', status: 'failed', request: { title: 'Draft an agenda' }, error: { message: 'Provider timed out' }, createdAt: 1 },
    { id: 'cancelled-task', kind: 'cowork_agent', status: 'cancelled', request: { title: 'Review notes' }, createdAt: 1 },
  ] } }))
  await page.goto('/tasks')
  const completed = page.getByRole('article').filter({ hasText: 'Summarize weekly notes' })
  await expect(completed).toContainText('completed')
  await completed.getByRole('button', { name: 'Open result' }).click()
  await expect(completed).toContainText('Dashboard prototype completed.')
  await expect(page.getByText('raw-task-id')).toHaveCount(0)
  await expect(page.getByRole('article').filter({ hasText: 'Draft an agenda' })).toContainText('failed')
  await expect(page.getByRole('article').filter({ hasText: 'Review notes' })).toContainText('cancelled')
})

test('selects an agent and starts a chat', async ({ page }) => {
  await signIn(page)
  await page.goto('/agents')
  await expect(page.getByText(/Temporarily unavailable/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create custom agent' })).toBeVisible()
  await page.getByRole('button', { name: /Nemotron Bolt/ }).click()
  await expect(page.getByRole('status')).toContainText('Selected Nemotron Bolt')
  await page.getByRole('button', { name: 'Start chat' }).click()
  await expect(page.getByPlaceholder('Ask anything…')).toBeVisible()
})

test('retries a failed reply with another model and keeps one user message', async ({ page }) => {
  await signIn(page)
  await page.route('**/v1/agent/models', route => route.fulfill({ json: {
    models: [models[0], { ...models[1], readiness: 'configured' }], defaultModel: 'bolt', current: 'dabba', effort: 'medium',
  } }))
  const prompt = 'Summarize the Atlas notes'
  const requestedModels: string[] = []
  await page.route('**/v1/chat/completions', route => {
    const body = route.request().postDataJSON()
    if (JSON.stringify(body).includes('concise chat title')) {
      return route.fulfill({ json: { choices: [{ message: { content: 'Atlas summary' } }] } })
    }
    requestedModels.push(body.model)
    if (requestedModels.length === 1) {
      return route.fulfill({ contentType: 'text/event-stream', body: 'data: {"error":{"message":"Provider timed out"}}\n\n' })
    }
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"choices":[{"delta":{"content":"The Atlas notes were summarized."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    })
  })

  await page.goto('/')
  const composer = page.getByPlaceholder('Ask anything…')
  await expect(page.getByRole('button', { name: /Nemotron Bolt/ }).first()).toBeVisible()
  await composer.fill(prompt)
  await composer.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: 'Reply failed' })).toBeVisible()
  await page.getByRole('button', { name: 'Retry with another model' }).click()
  await page.getByRole('button', { name: /Nemotron Lightning/ }).click()
  await expect(page.getByText('The Atlas notes were summarized.')).toBeVisible()
  expect(requestedModels).toEqual(['bolt', 'lightning'])
  await expect(page.getByRole('main').getByRole('paragraph').filter({ hasText: new RegExp(`^${prompt}$`) })).toHaveCount(1)
})

test('shows project and picked skill in the composer before sending', async ({ page }) => {
  await signIn(page)
  await page.addInitScript(() => localStorage.setItem('dabba-projects', JSON.stringify([
    { id: 'atlas', name: 'Atlas', instructions: 'Use the Atlas project notes.', color: '#c96442', createdAt: 1 },
  ])))
  await page.route('**/v1/platform/skills', route => route.fulfill({ json: { skills: [
    { id: 'summary', name: 'Build a summary', instructions: 'Summarize in three bullets.' },
  ] } }))
  await page.goto('/projects')
  await page.getByTitle('New chat in this project').click()
  await expect(page.getByText('Project · Atlas', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add photos, files, and more' }).click()
  const menu = page.getByRole('dialog', { name: 'Add photos, files, and more' })
  await menu.getByRole('button', { name: 'Skills', exact: true }).click()
  await menu.getByText('Build a summary', { exact: true }).click()
  await expect(page.getByRole('button', { name: 'Turn off Build a summary' })).toBeVisible()
  await expect(page.getByText('Project · Atlas', { exact: true })).toBeVisible()
})

test('previews fictional notes using the deployment model before saving a weekly skill', async ({ page }) => {
  await signIn(page)
  let prompt: { instructions?: string; model?: string } = {}
  let skill: { name?: string; instructions?: string } = {}
  await page.route('**/v1/platform/scheduled-skills/preview', route => {
    prompt = route.request().postDataJSON()
    return route.fulfill({ json: { content: 'Atlas shipped its dashboard prototype.' } })
  })
  await page.route('**/v1/platform/skills', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { skills: [] } })
    skill = route.request().postDataJSON()
    return route.fulfill({ json: { id: 'weekly-skill', ...skill } })
  })
  await page.goto('/scheduled-skills')
  await page.getByRole('button', { name: 'Use sample notes' }).click()
  await expect(page.getByRole('button', { name: 'Create schedule' })).toBeDisabled()
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('bolt')
  await page.getByRole('button', { name: 'Run once' }).click()
  await expect.poll(() => prompt.model).toBe('bolt')
  expect(prompt.instructions).toContain('Fictional notes')
  await expect(page.getByRole('region', { name: 'Preview result' })).toContainText('Atlas shipped its dashboard prototype.')
  await page.getByRole('button', { name: 'Save as skill' }).click()
  await expect(page.getByRole('button', { name: 'Skill saved' })).toBeDisabled()
  expect(skill.name).toBe('Weekly status report')
  expect(skill.instructions).not.toContain('Fictional notes')
})
