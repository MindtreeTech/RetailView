import { expect, test } from '@playwright/test';

test.describe('executive sales journey', () => {
  test('signs in as a dev persona and sees the sales overview', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);

    await page.getByRole('button', { name: /Erin Executive/ }).click();

    await expect(page).toHaveURL(/\/sales/);
    await expect(page.getByRole('heading', { level: 1, name: /Sales overview/ })).toBeVisible();
    for (const label of ['Net sales', 'Online share', 'Average basket', 'Gross margin']) {
      await expect(page.getByRole('group', { name: label })).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: 'Top categories' })).toBeVisible();

    // Changing the period is reflected in the URL so the view can be shared.
    await page.getByRole('combobox', { name: 'Period' }).click();
    await page.getByRole('option', { name: 'Last 28 days' }).click();
    await expect(page).toHaveURL(/days=28/);
    await expect(page.getByRole('heading', { level: 1, name: /last 28 days/i })).toBeVisible();
  });

  test('a store manager cannot open the customer module', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: /Store Manager 101/ }).click();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Customers' })).toHaveCount(0);
    await page.goto('/customers');
    await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
  });
});
