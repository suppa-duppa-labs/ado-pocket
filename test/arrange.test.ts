import { expect, test } from 'bun:test';
import { arrange, beside } from '../client/src/arrange';

const screenshot = { width: 1280, height: 800 };
const phoneShot = { width: 390, height: 844 };

test('puts wide pictures under each other on a phone and side by side in a wide window', () => {
  const pair = [screenshot, screenshot];
  expect(arrange(pair, { width: 390, height: 700 }, 12, 0).columns).toBe(1);
  expect(arrange(pair, { width: 1800, height: 700 }, 12, 0).columns).toBe(2);
  expect(arrange([phoneShot, phoneShot], { width: 390, height: 700 }, 12, 0).columns).toBe(2);
});

test('keeps one scale, so a page that grew does not look smaller', () => {
  const { places } = arrange(
    [screenshot, { width: 1280, height: 1000 }],
    { width: 1400, height: 700 },
    12,
    0,
  );
  expect(places[0]?.width).toBe(places[1]?.width ?? 0);
});

test('lets a small picture keep its own scale next to a very large one', () => {
  const { places } = arrange(
    [
      { width: 4000, height: 3000 },
      { width: 300, height: 200 },
    ],
    { width: 1212, height: 700 },
    12,
    0,
  );
  expect(places[1]).toEqual({ width: 300, height: 200 });
});

test('compares a picture with its table row, or with its neighbour', () => {
  const [a, b] = ['row a', 'row b'];
  expect(beside([null, a, a, b, b], 4)).toEqual([3, 4]);
  expect(beside([null, a, a], 0)).toEqual([0, 1]);
  expect(beside([null, null], 1)).toEqual([0, 1]);
});
