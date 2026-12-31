import type { Scene } from '../scripts/news-pictures';

export const scene: Scene = {
  path: '/board',
  view: { width: 1000, height: 563 },
  async play({ page, glide, hold }) {
    await page.locator('.card').first().waitFor();
    await page.getByRole('button', { name: 'Choose a board' }).click();
    await page.getByRole('menuitemradio', { name: 'Payments' }).click();
    const column = page.getByRole('region', { name: 'Released', exact: true });
    await column.waitFor();
    await page.waitForTimeout(500);
    const box = await page.locator('li[data-ticket="4314"]').boundingBox();
    const thin = await column.boundingBox();
    if (!box || !thin) throw new Error('The board has no ticket to move');
    await hold(900);
    await glide(box.x + 90, box.y + 40, 12);
    await page.mouse.down();
    await glide(thin.x + 14, box.y + 110, 18);
    for (let i = 0; i < 5; i++) await hold(80);
    await hold(700);
    await glide(thin.x - 40, box.y + 90, 6);
    await page.mouse.up();
    for (let i = 0; i < 6; i++) await hold(80);
    await hold(1800);
  },
};
