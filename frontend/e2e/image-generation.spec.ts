import { expect, test } from '@playwright/test'
import { FLUX_IMAGE_MODEL, HORDE_IMAGE_MODEL } from '../src/lib/models'

const imageModels = [
  {
    id: FLUX_IMAGE_MODEL, name: 'FLUX.1-dev (Image)', provider: 'nvidia', size: '1024x1024', extension: 'png',
    image: { b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGh4AAAAASUVORK5CYII=' },
  },
  {
    id: HORDE_IMAGE_MODEL, name: 'AI Horde (Image)', provider: 'aihorde', size: '768x512', extension: 'webp',
    image: { b64_json: 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAUAmJaQAA3AA/v02aAA=', mime_type: 'image/webp' },
  },
]

for (const model of imageModels) {
  test(`sending a prompt with ${model.name} selected generates an image`, async ({ page }) => {
    let requests = 0
    await page.addInitScript(() => localStorage.setItem('dabba-session-token', 'test-session'))
    await page.route('**/v1/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('/identity/me')) {
        return route.fulfill({ json: { id: 'owner', name: 'Owner', email: 'owner@example.com', role: 'admin' } })
      }
      if (path === '/v1/agent/models') {
        return route.fulfill({ json: { models: [{ id: model.id, name: model.name, provider: model.provider, tier: 'high', has_key: true }] } })
      }
      if (path === '/v1/images/generations') {
        expect(route.request().postDataJSON()).toMatchObject({ prompt: 'A mountain at sunset', model: model.id, size: model.size })
        if (++requests === 1) return route.fulfill({ status: 503, json: { detail: 'Image provider temporarily unavailable.' } })
        return route.fulfill({ json: { data: [model.image] } })
      }
      expect(path).not.toBe('/v1/chat/completions')
      return route.fulfill({ json: [] })
    })

    await page.goto('/')
    await page.getByRole('button', { name: /Change model/ }).click()
    await page.getByRole('dialog', { name: 'Choose model' }).getByRole('button', { name: model.name }).click()
    const prompt = page.getByPlaceholder('Describe the image to generate…')
    await prompt.fill('A mountain at sunset')
    await prompt.press('Enter')
    await expect(page.getByText('Image provider temporarily unavailable.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Recover reply' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    const image = page.getByRole('img', { name: /generated/ })
    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
    await expect(page.getByRole('link', { name: 'Download image 1' })).toHaveAttribute('download', `dabba-image-1.${model.extension}`)
    expect(requests).toBe(2)
    await expect(page.getByRole('button', { name: 'Show code example' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Regenerate image' }).click()
    await expect.poll(() => requests).toBe(3)
    await expect(image).toBeVisible()
    await expect(page.getByRole('main').getByRole('paragraph').filter({ hasText: /^A mountain at sunset$/ })).toHaveCount(1)
  })
}
