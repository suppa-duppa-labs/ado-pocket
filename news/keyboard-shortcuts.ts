import type { Scene } from '../scripts/news-pictures';

export const scene: Scene = {
  path: '/pr/101/changes/src/values.ts',
  clip: { x: 402, y: 299, width: 476 },
  async play({ page, glide, hold }) {
    await page.locator('.work .ln').first().waitFor();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const row = sheet.locator('.shortcut').filter({ has: page.getByText('Next file', { exact: true }) });
    const keys = row.locator('.shortcut-keys').first();
    await keys.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    const box = await keys.boundingBox();
    if (!box) throw new Error('Next file has no keys');
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await hold(700);
    await glide(x, y, 14);
    await keys.click();
    await hold(900);
    await page.keyboard.press('n');
    await keys.getByText('N').waitFor();
    await hold(500);
    await glide(x - 120, y + 110, 10);
    await hold(1800);
  },
};
