import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'screenshots');
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const base = 'http://127.0.0.1:5173';

await page.goto(base);
await page.getByText('DEMO MODE').waitFor();
await page.getByRole('link', { name: /F01 Partnership/ }).waitFor();
await page.screenshot({ path: path.join(out, 'inbox.png') });

await page.getByLabel('Search inbox').fill('F14');
await page.getByRole('link', { name: /F14 Synthetic/ }).waitFor();
const visibleSubjects = await page.locator('.messages .subject').allTextContents();
if (visibleSubjects.length !== 1 || !visibleSubjects[0]?.includes('F14')) {
  throw new Error(`Search did not isolate F14: ${visibleSubjects.join(' | ')}`);
}

await page.goto(`${base}/emails/11111111-1111-4111-8111-111111111101`);
await page.getByRole('button', { name: 'Analyze email' }).click();
await page.getByTestId('budget-value').filter({ hasText: 'USD 5,000.00' }).waitFor();
await page.getByText('Partnership intent').waitFor();
await page.screenshot({ path: path.join(out, 'f01-analyzed.png') });

await page.getByRole('button', { name: 'Confirm review' }).click();
await page.getByRole('button', { name: 'Generate reply' }).click();
const reply = page.getByLabel('Reply body');
await reply.waitFor();
await reply.fill((await reply.inputValue()).replace('[Your name]', 'Avery Reviewer'));
await page.getByRole('button', { name: 'Save draft' }).click();
await page.getByRole('button', { name: 'Approve draft' }).click();
await page.getByRole('button', { name: 'Approve this revision' }).click();
await page.getByText('Status: Approved').waitFor();
await page.getByRole('status').waitFor();
await page.getByRole('status').waitFor({ state: 'hidden' });
await page.screenshot({ path: path.join(out, 'f01-approved.png') });

await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: path.join(out, 'f01-narrow.png') });
const back = page.getByRole('link', { name: 'Back to inbox' });
if (!(await back.isVisible())) throw new Error('Back link is hidden on a narrow viewport.');

await browser.close();
console.log('Captured screenshots and checked search, analysis, approval, and the narrow layout.');
