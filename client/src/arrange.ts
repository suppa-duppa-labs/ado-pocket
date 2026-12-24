export type Size = { width: number; height: number };
export type Arrangement = { columns: number; cell: Size; places: Size[] };

const TOO_SMALL = 2;

/**
 * Lays pictures next to each other as large as the box allows, all at one scale so that what is the
 * same size in two pictures looks the same size. One that would come out tiny gets a scale of its own.
 */
export function arrange(sizes: Size[], box: Size, gap: number, label: number): Arrangement {
  let best: (Arrangement & { area: number }) | null = null;
  for (let columns = sizes.length; columns > 0; columns--) {
    const rows = Math.ceil(sizes.length / columns);
    const cell = {
      width: Math.max((box.width - gap * (columns - 1)) / columns, 1),
      height: Math.max((box.height - gap * (rows - 1)) / rows - label, 1),
    };
    const fits = sizes.map((s) => Math.min(1, cell.width / s.width, cell.height / s.height));
    const common = Math.min(...fits);
    const places = sizes.map((s, i) => {
      const own = fits[i] ?? common;
      const scale = own / common > TOO_SMALL ? own : common;
      return { width: s.width * scale, height: s.height * scale };
    });
    const area = places.reduce((sum, p) => sum + p.width * p.height, 0);
    if (!best || area > best.area * 1.01) best = { columns, cell, places, area };
  }
  if (!best) throw new Error('Nothing to arrange');
  return { columns: best.columns, cell: best.cell, places: best.places };
}

/** What to compare the picture at `index` with: those in its table row, or else its neighbour. */
export function beside(rows: (unknown | null)[], index: number): number[] {
  const row = rows[index];
  const same = row ? rows.flatMap((r, i) => (r === row ? [i] : [])) : [];
  if (same.length > 1) return same;
  return index + 1 < rows.length ? [index, index + 1] : [index - 1, index];
}
