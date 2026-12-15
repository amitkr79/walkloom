import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Phase 10 Guided AI Navigator ("Ask Anywhere")', () => {
  test('matches offline query, shows grounded Step 0 checklist, guides multi-route workflow with hidden accordion, and refuses unverified queries', async ({
    page,
  }) => {
    await page.goto('/navigator.html');

    // Verify private citizen card is stripped from DOM context before any cloud prompt
    const domContext = await page.evaluate(() =>
      (window as unknown as { __sanitizePortalDOM(): string }).__sanitizePortalDOM(),
    );
    expect(domContext).not.toContain('123-45-6789');
    expect(domContext).not.toContain('jane.citizen@city.gov');
    expect(domContext).not.toContain('9876543210');

    // Open Ask launcher via "?" button
    await page.getByRole('button', { name: /Guide me/i }).click();
    const dialog = page.getByRole('dialog', { name: 'City Portal Guide' });
    await expect(dialog).toBeVisible();

    // Unverified query shows safe honest fallback and never invents rules
    const askInput = dialog.getByLabel('Ask what you want to do');
    await askInput.fill('How much is the spaceport yacht tax?');
    await dialog.getByRole('button', { name: 'Ask' }).click();
    await expect(dialog).toContainText("Couldn't verify steps on this site");

    // Verified offline Tier 1 query renders Step 0 checklist with source citations
    await askInput.fill('What documents do I need for license renewal?');
    await dialog.getByRole('button', { name: 'Ask' }).click();
    await expect(dialog.getByText(/Renew Driving License · 5 steps/)).toBeVisible();
    await expect(dialog).toContainText('Expiring driver license card');
    await expect(dialog).toContainText('Source: Required Documents (#requirements)');
    await expect(dialog).toContainText('Source: Renewal Fees (#requirements)');

    // Axe check while Step 0 checklist dialog is open
    const dialogAxe = await new AxeBuilder({ page }).analyze();
    expect(dialogAxe.violations).toEqual([]);

    // Launch multi-route interactive walkthrough
    await dialog.getByRole('button', { name: 'Start Guide' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-assistant-goal="pill"]')).toContainText(
      'Renew Driving License · Step 1/5',
    );

    // Step 1 (#home -> click Renew Driving License navigates to #requirements)
    await page.locator('#nav-requirements').click();
    await expect(page).toHaveURL(/#requirements$/);
    await expect(page.locator('[data-assistant-goal="pill"]')).toContainText('Step 2/5');

    // Step 2 (#requirements -> click Continue navigates to #application)
    await page.locator('#start-renewal').click();
    await expect(page).toHaveURL(/#application$/);
    await expect(page.locator('[data-assistant-goal="pill"]')).toContainText('Step 3/5');

    // Step 3 (#application -> click collapsed <details> summary opens mailing address input live)
    await page.locator('#address-toggle').click();
    await expect(page.locator('#address-input')).toBeVisible();
    await expect(page.locator('[data-assistant-goal="pill"]')).toContainText('Step 4/5');

    // Step 4 -> fill revealed street address input
    await page.locator('#address-input').fill('100 Civic Center Plaza');
    await expect(page.locator('[data-assistant-goal="pill"]')).toContainText('Step 5/5');

    // Step 5 -> submit application finishes multi-page goal & emits telemetry
    await page.locator('#submit-renewal').click();
    await expect(page.locator('#submit-status')).toBeVisible();
    await expect(page.locator('[data-assistant-goal="pill"]')).toHaveCount(0);

    const telemetryTypes = await page.evaluate(() =>
      (window as unknown as { __telemetry: Array<{ type: string }> }).__telemetry.map(
        (e) => e.type,
      ),
    );
    expect(telemetryTypes).toContain('assistant:unanswered');
    expect(telemetryTypes).toContain('assistant:matched');
    expect(telemetryTypes).toContain('assistant:goal-completed');
  });

  test('renders mobile bottom sheet cleanly with zero Axe violations and Esc restores focus', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/navigator.html');

    const trigger = page.getByRole('button', { name: /Guide me/i });
    await trigger.focus();
    await trigger.press('Enter');

    const backdrop = page.locator('.walkloom-ask__backdrop');
    await expect(backdrop).toHaveAttribute('data-sheet', 'true');
    const mobileAxe = await new AxeBuilder({ page }).analyze();
    expect(mobileAxe.violations).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(backdrop).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});
