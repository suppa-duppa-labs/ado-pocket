import type { Scene } from '../scripts/news-pictures';

export const scene: Scene = {
  path: '/',
  prefs: { listWidth: 420 },
  clip: { x: 0, y: 251, width: 419 },
  async play({ ask, hold, page }) {
    await ask('/edit?pr=102&draft=true');
    await page.reload();
    await page.getByRole('img', { name: 'Draft', exact: true }).waitFor();
    await page.getByText('+4').last().waitFor();
    await hold(1000);
  },
};
