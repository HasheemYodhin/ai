import { expect, type Locator, type Page } from '@playwright/test'

export async function openSidebarFor(page: Page, action: Locator) {
  const openSidebar = page.getByRole('button', { name: 'Open sidebar (Ctrl+B)' })

  // Wait for the workspace to render before checking whether it opened the sidebar.
  await expect(openSidebar.or(action).filter({ visible: true })).toBeVisible()
  if (await openSidebar.isVisible()) await openSidebar.click()
}
