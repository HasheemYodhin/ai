import { expect, test } from '@playwright/test'
import JSZip from 'jszip'

// A reply like a model's: a chat lead-in, a titled document, and a closing offer.
const REPLY = [
  'Sure! Here is the document you asked for:',
  '',
  '# Onboarding Checklist',
  '',
  'A short guide for **new engineers**.',
  '',
  '## Week one',
  '',
  '- Get repository access',
  '- Set up the local environment',
  '',
  '## Tasks',
  '',
  '| Task | Owner |',
  '| --- | --- |',
  '| Laptop setup | IT |',
  '',
  'Let me know if you want changes!',
].join('\n')

const SUMMARY = 'A week-one onboarding checklist with responsibilities for new engineers.'

test('exports all five formats and saves and downloads a revised draft in Document Studio', async ({ page }) => {
  let modelPrompt = ''
  let modelCalls = 0
  let revision = 0
  let finishDraft!: () => void
  const drafting = new Promise<void>(resolve => { finishDraft = resolve })
  let finishPdfLoad!: () => void
  const pdfLoading = new Promise<void>(resolve => { finishPdfLoad = resolve })
  await page.route('**/src/lib/documents/pdf.ts*', async route => {
    await pdfLoading
    await route.continue()
  })
  await page.addInitScript(() => localStorage.setItem('dabba-session-token', 'test-session'))
  await page.route('**/v1/**', async route => {
    const request = route.request()
    const url = request.url()
    if (url.includes('/identity/me')) {
      return route.fulfill({ json: { id: 'u1', name: 'Test User', email: 'user@example.com', role: 'admin', createdAt: 0, updatedAt: 0 } })
    }
    if (url.includes('/skills/match')) return route.fulfill({ json: { skill: null } })
    if (url.includes('/v1/chat/completions')) {
      const sse = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text, reasoning_content: 'Private file draft' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
      const isTitleRequest = (request.postData() ?? '').includes('chat title')
      if (!isTitleRequest) {
        modelPrompt = request.postData() ?? ''
        modelCalls++
      }
      if (!isTitleRequest) await drafting
      return route.fulfill({ contentType: 'text/event-stream', body: sse(isTitleRequest ? 'Checklist' : `Chat summary: ${SUMMARY}\n\n${REPLY}`) })
    }
    if (url.includes('/v1/conversations?')) return route.fulfill({ json: { conversations: [] } })
    if (request.method() === 'PUT' && url.includes('/v1/conversations/')) {
      return route.fulfill({ json: { revision: ++revision } })
    }
    return route.fulfill({ json: [] })
  })

  await page.goto('/')
  const box = page.getByPlaceholder('Ask anything…')
  await box.fill('Please create a PDF, Word document, Excel workbook, PowerPoint and Markdown file for an onboarding checklist using the Technical template')
  await box.press('Enter')
  const progress = page.getByRole('status', { name: 'File preparation' })
  const log = page.getByRole('list', { name: 'File preparation log' })
  const formats = ['PDF', 'Word', 'Excel', 'PowerPoint', 'Markdown']
  try {
    await expect(progress).toHaveText('Drafting document content…')
    await expect(log.getByRole('listitem')).toHaveCount(formats.length)
    for (const name of formats) {
      await expect(log.getByRole('listitem').filter({ hasText: name })).toContainText('Queued')
    }
    finishDraft()
    await expect(progress).toHaveText('Building PDF…')
  } finally {
    finishDraft()
    finishPdfLoad()
  }

  // Named after the document's own title, not after the request. The libraries load on demand, so allow time.
  const links = page.locator('a[download]')
  await expect(links).toHaveCount(5, { timeout: 60_000 })
  for (const extension of ['pdf', 'docx', 'xlsx', 'pptx', 'md']) {
    await expect(page.locator(`a[download="onboarding-checklist.${extension}"]`)).toBeVisible()
  }
  await expect(progress).toHaveText('Files ready')
  await progress.click()
  for (const name of formats) {
    await expect(log.getByRole('listitem').filter({ hasText: name })).toContainText('Ready')
  }
  expect(modelPrompt).toContain('Document template: Technical')
  expect(modelPrompt).toContain('Chat summary:')
  await expect(page.getByText(SUMMARY, { exact: true })).toHaveCount(1)
  await expect(page.getByRole('main').getByText('Get repository access', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('main').getByText('Thinking', { exact: true })).toHaveCount(0)

  const [powerPoint] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('a[download="onboarding-checklist.pptx"]').click(),
  ])
  const powerPointChunks: Buffer[] = []
  for await (const chunk of await powerPoint.createReadStream()) powerPointChunks.push(Buffer.from(chunk))
  const archive = await JSZip.loadAsync(Buffer.concat(powerPointChunks))
  expect(archive.file('ppt/presentation.xml')).toBeTruthy()
  const slides = await Promise.all(archive.file(/^ppt\/slides\/slide\d+\.xml$/).map(file => file.async('string')))
  expect(slides.join('\n')).toContain('Onboarding Checklist')

  // The Markdown file is the document only: no lead-in, no closing offer.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('a[download="onboarding-checklist.md"]').click(),
  ])
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  const markdown = Buffer.concat(chunks).toString('utf8')
  expect(markdown.startsWith('# Onboarding Checklist')).toBe(true)
  expect(markdown).not.toContain('Sure!')
  expect(markdown).not.toContain('Let me know')
  expect(markdown).not.toContain(SUMMARY)
  expect(markdown.endsWith('\n')).toBe(true)

  await page.getByRole('button', { name: 'Edit draft for onboarding-checklist.pdf' }).click()
  const studio = page.getByRole('dialog', { name: 'Document Studio' })
  const draft = studio.getByRole('textbox', { name: 'Draft (Markdown)' })
  const template = studio.getByLabel('PDF and Word template')
  await expect(draft).toHaveValue(markdown.trimEnd())
  await expect(template).toHaveValue('technical')
  const revised = '# Onboarding Checklist\n\n## Day one\n\n- Set up two-factor authentication.\n\nLet me know when your account is ready.'
  await draft.fill(revised)
  await template.selectOption('minimal')
  await studio.getByRole('button', { name: 'Compare with original' }).click()
  await expect(studio.getByRole('textbox', { name: 'Original (Markdown)' })).toHaveValue(markdown.trimEnd())

  const savedResponse = page.waitForResponse(response => {
    const request = response.request()
    return request.method() === 'PUT'
      && new URL(request.url()).pathname.startsWith('/v1/conversations/')
      && request.postDataJSON().messages.some((message: { documentDraft?: { body: string } }) => message.documentDraft?.body === revised)
  })
  await studio.getByRole('button', { name: 'Save draft' }).click()
  expect((await savedResponse).ok()).toBe(true)
  await expect(studio).toBeHidden()
  await expect(page.locator('a[download="onboarding-checklist.md"]')).toBeVisible()

  await page.getByRole('button', { name: 'Edit draft for onboarding-checklist.pdf' }).click()
  await expect(draft).toHaveValue(revised)
  await expect(template).toHaveValue('minimal')
  const exportButton = studio.getByRole('button', { name: 'Download revised file' })
  const [revisedPdf] = await Promise.all([page.waitForEvent('download'), exportButton.click()])
  expect(revisedPdf.suggestedFilename()).toBe('onboarding-checklist-revised.pdf')
  await studio.getByLabel('Export format').selectOption('md')
  await expect(template).toBeDisabled()
  const [revisedDownload] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ])
  expect(revisedDownload.suggestedFilename()).toBe('onboarding-checklist-revised.md')
  const revisedChunks: Buffer[] = []
  for await (const chunk of await revisedDownload.createReadStream()) revisedChunks.push(Buffer.from(chunk))
  expect(Buffer.concat(revisedChunks).toString('utf8')).toBe(revised)
  expect(modelCalls).toBe(1)
})

for (const explicitMode of [false, true]) {
  test(explicitMode ? 'retries only the format selected in résumé mode' : 'creates ATS résumé downloads from a résumé request without a format', async ({ page }, testInfo) => {
    const resume = [
      '# Mira Rao', '',
      'mira.rao@example.com | +91 00000 00000 | [LinkedIn](https://linkedin.com/in/example-mira)', '',
      'Bengaluru, India', '',
      '## Professional Summary', '',
      'Data analyst who builds reliable reporting, automates data checks, and documents metrics for support and product teams.', '',
      '## Skills', '',
      '**Languages and tools** | SQL, Python, Excel, Power BI', '',
      '**Analysis** | Data validation, dashboard design, stakeholder reporting', '',
      '## Professional Experience', '',
      '### Data Analyst', '',
      'Example Analytics | Bengaluru', '',
      'Feb 2023 - Present', '',
      '- Automated three monthly reporting workflows with SQL and Python.',
      '- Built a Power BI dashboard for support and product teams.',
      '- Introduced completeness checks for recurring extracts and wrote a handover guide.', '',
      '### Reporting Associate', '',
      'Example Retail | Mysuru', '',
      'Jul 2021 - Jan 2023', '',
      '- Reconciled weekly inventory and sales reports across five stores.',
      '- Documented common reporting discrepancies so store managers could investigate them.', '',
      '## Education', '',
      'B.Sc. Statistics | Example University | 2021', '',
      '## Projects', '',
      '[Public transport analysis](https://example.com/transport) | Built a dashboard from open transport data and documented the cleaning steps.',
    ].join('\n')
    let modelPrompt = ''
    let modelCalls = 0
    if (explicitMode) {
      // Fail the first build after the module has loaded. A retry runs the real Word exporter.
      await page.route('**/src/lib/documents/docx.ts*', async route => {
        const response = await route.fetch()
        const module = (await response.text()).replace(
          'export async function createDocxBlob(',
          'async function buildTestDocxBlob(',
        )
        return route.fulfill({ response, body: `${module}
let failOnce = true;
export async function createDocxBlob(...args) {
  if (failOnce) {
    failOnce = false;
    throw new Error('Transient Word export failure');
  }
  return buildTestDocxBlob(...args);
}` })
      })
    }
    await page.addInitScript(() => localStorage.setItem('dabba-session-token', 'test-session'))
    await page.route('**/v1/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('/identity/me')) {
        return route.fulfill({ json: { id: 'u1', name: 'Test User', email: 'user@example.com', role: 'admin' } })
      }
      if (path.endsWith('/skills/match')) return route.fulfill({ json: { skill: null } })
      if (path.endsWith('/skills')) return route.fulfill({ json: { skills: [] } })
      if (path === '/v1/chat/completions') {
        const payload = route.request().postData() ?? ''
        if (payload.includes('chat title')) return route.fulfill({ contentType: 'text/event-stream', body: 'data: [DONE]\n\n' })
        modelPrompt = payload
        modelCalls++
        const reply = 'Chat summary: A résumé for a data analyst.\n\n' + resume
        const frame = JSON.stringify({ choices: [{ delta: { content: reply }, finish_reason: 'stop' }] })
        return route.fulfill({ contentType: 'text/event-stream', body: `data: ${frame}\n\ndata: [DONE]\n\n` })
      }
      if (path === '/v1/conversations') return route.fulfill({ json: { conversations: [] } })
      return route.fulfill({ json: [] })
    })

    await page.goto('/')
    if (explicitMode) {
      await page.getByRole('button', { name: 'Add photos, files, and more' }).click()
      await page.getByRole('button', { name: 'Create résumé' }).click()
      const formats = page.getByRole('group', { name: 'Résumé formats' })
      await expect(formats.getByRole('checkbox', { name: 'Word' })).toBeChecked()
      await page.getByLabel('Résumé template').selectOption('resume-executive')
      await formats.getByRole('checkbox', { name: 'PDF' }).uncheck()
    }
    const box = page.getByPlaceholder(explicitMode ? 'Describe your experience or attach your résumé…' : 'Ask anything…')
    await box.fill(explicitMode ? 'Data analyst with SQL and Power BI experience' : 'Please create my résumé for a data analyst role')
    await box.press('Enter')
    const progress = page.getByRole('status', { name: 'File preparation' })
    if (explicitMode) {
      await expect(progress).toHaveText('Files could not be created')
      await expect(page.locator('a[download]')).toHaveCount(0)
      await page.getByRole('button', { name: 'Retry Word' }).click()
    }
    await expect(progress).toHaveText('Files ready', { timeout: 60_000 })
    expect(modelCalls).toBe(1)
    expect(modelPrompt).toContain(explicitMode ? 'Document template: Executive Résumé' : 'Document template: ATS Resume')
    await expect(page.getByText('A résumé for a data analyst.', { exact: true })).toBeVisible()
    if (explicitMode) await expect(page.locator('a[download]')).toHaveCount(1)
    for (const extension of explicitMode ? ['docx'] : ['pdf', 'docx']) {
      const name = `mira-rao.${extension}`
      const link = page.locator(`a[download="${name}"]`)
      await expect(link).toBeVisible()
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
      await download.saveAs(testInfo.outputPath(name))
    }
    if (!explicitMode) {
      await page.getByRole('button', { name: 'Edit draft for mira-rao.pdf' }).click()
      const studio = page.getByRole('dialog', { name: 'Document Studio' })
      await studio.getByLabel('PDF and Word template').selectOption('resume-modern')
      const [modernPdf] = await Promise.all([
        page.waitForEvent('download'),
        studio.getByRole('button', { name: 'Download revised file' }).click(),
      ])
      await modernPdf.saveAs(testInfo.outputPath('mira-rao-modern.pdf'))
      expect(modelCalls).toBe(1)
    }
  })
}
