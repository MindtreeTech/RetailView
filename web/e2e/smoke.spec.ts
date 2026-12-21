import { expect, Page, test } from '@playwright/test';

/** Visits every module as an admin and fails on uncaught errors or console errors. */
async function signIn(page: Page, name: RegExp) {
  await page.goto('/login');
  await page.getByRole('button', { name }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

test('every module renders without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await signIn(page, /Alex Admin/);

  const pages: [string, RegExp][] = [
    ['/sales', /Sales overview/],
    ['/stores', /Store comparison/],
    ['/stock', /Stock alerts/],
    ['/customers', /Customer segments/],
    ['/suppliers', /Supplier performance/],
    ['/admin', /Admin/],
  ];
  for (const [path, heading] of pages) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: new RegExp(`^${path.slice(1)}$`, 'i') }).click();
    await expect(page).toHaveURL(new RegExp(path));
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await page.waitForLoadState('networkidle');
  }

  // Supplier drill-down
  await page.goto('/suppliers');
  await page.locator('.ag-row').first().click();
  await expect(page).toHaveURL(/\/suppliers\/SUP/);
  await expect(page.getByRole('heading', { name: 'Purchase orders' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('stock alert dismiss needs a reason and records the decision', async ({ page }, testInfo) => {
  // Each project dismisses a different alert so parallel runs against one API do not collide.
  const product = testInfo.project.name === 'tablet' ? 'Linen sheet set' : 'Air fryer 5L';
  await signIn(page, /Pat Planner/);
  await page.goto('/stock');
  const actions = page.getByRole('group', { name: new RegExp(`Actions for ${product}`) });
  await expect(actions).toBeVisible();
  await actions.getByRole('button', { name: 'Dismiss' }).click();
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'Dismiss' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Reason/).fill('Seasonal range ending');
  await confirm.click();
  await expect(page.getByText('Decision recorded.')).toBeVisible();
});
