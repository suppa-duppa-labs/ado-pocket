import type { Scene } from '../scripts/news-pictures';

export const scene: Scene = {
  path: '/pr/101/changes/src/values.ts',
  prefs: { listOpen: false },
  view: { width: 1440, height: 810 },
  async play({ page, glide, hold }) {
    const talk = page.getByRole('region', { name: 'Conversation' });
    await page.locator('.work .ln').first().waitFor();
    await talk.getByRole('heading', { level: 1 }).waitFor();
    const edge = async () => {
      const box = await talk.boundingBox();
      return box ? box.x + box.width - 1 : 0;
    };
    const usual = await edge();
    await hold(700);
    await glide(usual, 420, 8);
    await page.mouse.down();
    await glide(usual - 60, 420, 10);
    await glide(650, 420, 16);
    await page.mouse.up();
    await hold(1600);
  },
};
