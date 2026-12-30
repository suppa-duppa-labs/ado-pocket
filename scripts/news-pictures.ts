import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { $ } from 'bun';
import { type News, PICTURE, pictureOf } from '../shared/news';
import { NEWS, readNews } from './read-news';

const SERVER = join(import.meta.dir, '../e2e/server.ts');
const POINTER =
  '<svg width="20" height="20" viewBox="0 0 20 20"><path d="M3 1v15l4-3.6 2.5 5.8 2.6-1.1-2.5-5.7H15z" fill="#000" stroke="#fff" stroke-width="1.4"/></svg>';
const FRAME_MS = 80;
const AT_ONCE = 4;
/** For AV1: 0 is the best, 63 the smallest. */
const STILL_QUALITY = 18;
const MOVING_QUALITY = 26;

type Frame = { file: string; ms: number };

export type Stage = {
  page: Page;
  /** Asks something of the stand-in Azure DevOps; `e2e/server.ts` has what it knows. */
  ask: (path: string) => Promise<string>;
  /** Moves the mouse there and keeps every step of the way as a frame. */
  glide: (x: number, y: number, frames?: number) => Promise<void>;
  /** Keeps what is on screen as a frame that stays for so long. */
  hold: (ms: number) => Promise<void>;
};

/** What the picture of an entry shows. The last thing on screen is also the picture that stands still. */
export type Scene = {
  path: string;
  prefs?: Record<string, unknown>;
  view?: { width: number; height: number };
  /** The part of the page to show, with 9 of height to 16 of width; without it the whole page. */
  clip?: { x: number; y: number; width: number };
  play: (stage: Stage) => Promise<void>;
};

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

async function openServer(): Promise<{ url: string; control: string; close: () => Promise<void> }> {
  const azure = await mkdtemp(join(tmpdir(), 'ado-pocket-az-'));
  const [port, controlPort] = [await freePort(), await freePort()];
  const url = `http://localhost:${port}`;
  const control = `http://127.0.0.1:${controlPort}`;
  const env = { ...process.env, AZURE_CONFIG_DIR: azure, ORIGIN: url };
  const server: ChildProcess = spawn('bun', [SERVER], {
    env: { ...env, PORT: `${port}`, CONTROL_PORT: `${controlPort}` },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const close = async () => {
    if (server.exitCode === null && server.kill()) await once(server, 'exit');
    await rm(azure, { recursive: true, force: true });
  };
  for (let tries = 0; tries < 100; tries++) {
    if (server.exitCode !== null) break;
    if (await fetch(control).catch(() => null)) return { url, control, close };
    await Bun.sleep(100);
  }
  await close();
  throw new Error('The stand-in did not start');
}

async function photograph(scene: Scene, dark: boolean, to: string) {
  const {
    path,
    prefs = {},
    view = { width: 1280, height: 720 },
    clip = { x: 0, y: 0, width: view.width },
  } = scene;
  const server = await openServer();
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const context = await browser.newContext({
      viewport: view,
      deviceScaleFactor: PICTURE.width / clip.width,
      colorScheme: dark ? 'dark' : 'light',
    });
    const ask = async (what: string) => (await fetch(server.control + what)).text();
    const [name = '', value = ''] = (await ask('/session')).split('=');
    await context.addCookies([{ name, value, url: server.url }]);
    const known = (await readNews()).map((n) => n.id);
    await context.addInitScript(
      (kept) => {
        for (const [key, value] of Object.entries(kept))
          if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
      },
      { prefs, news: known },
    );
    const page = await context.newPage();
    await page.goto(server.url + path);
    const frames: Frame[] = [];
    const hold = async (ms: number) => {
      const file = join(to, `${`${frames.length}`.padStart(4, '0')}.png`);
      const height = (clip.width * PICTURE.height) / PICTURE.width;
      await page.screenshot({ path: file, clip: { ...clip, height } });
      frames.push({ file, ms });
    };
    let at: { x: number; y: number } | null = null;
    const glide = async (x: number, y: number, count = 12) => {
      if (!at) {
        await page.evaluate((pointer) => {
          const el = document.createElement('div');
          el.innerHTML = pointer;
          el.popover = 'manual';
          el.style.cssText =
            'inset:auto;left:-99px;top:0;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none';
          document.body.append(el);
          // In the top layer, it is above a dialog too.
          el.showPopover();
          window.addEventListener(
            'pointermove',
            (e) => Object.assign(el.style, { left: `${e.clientX - 3}px`, top: `${e.clientY - 1}px` }),
            { capture: true },
          );
        }, POINTER);
        at = { x: x + 140, y: y + 90 };
      }
      const from = at;
      for (let i = 1; i <= count; i++) {
        const part = (1 - Math.cos((Math.PI * i) / count)) / 2;
        await page.mouse.move(from.x + (x - from.x) * part, from.y + (y - from.y) * part);
        await hold(FRAME_MS);
      }
      at = { x, y };
    };
    await scene.play({ page, ask, glide, hold });
    return frames;
  } finally {
    await browser.close();
    await server.close();
  }
}

async function encode(frames: Frame[], to: string, quality: number) {
  const list = `${frames[0]?.file}.txt`;
  const lines = frames.flatMap(({ file, ms }) => [`file '${file}'`, `duration ${ms / 1000}`]);
  // Without the last one named again, ffmpeg gives it no time.
  if (frames.length > 1) lines.push(`file '${frames.at(-1)?.file}'`);
  await Bun.write(list, ['ffconcat version 1.0', ...lines].join('\n'));
  const size = `scale=${PICTURE.width}:${PICTURE.height}:flags=lanczos:out_color_matrix=bt709:out_range=tv`;
  const colors = '-colorspace bt709 -color_primaries bt709 -color_trc iec61966-2-1 -color_range tv'.split(
    ' ',
  );
  await $`ffmpeg -v error -y -f concat -safe 0 -i ${list} -vf ${size},format=yuv420p ${colors} -fps_mode vfr -c:v libsvtav1 -preset 2 -crf ${quality} -f avif -loop 0 ${to}`.env(
    { ...process.env, SVT_LOG: '1' },
  );
}

async function picture({ id, picture }: News, dark: boolean) {
  const { scene } = (await import(join(NEWS, `${id}.ts`))) as { scene: Scene };
  const work = await mkdtemp(join(tmpdir(), 'ado-pocket-news-'));
  try {
    const frames = await photograph(scene, dark, work);
    const last = frames.at(-1);
    if (!last) throw new Error(`${id} shows nothing`);
    await encode([last], join(NEWS, pictureOf(id, dark)), STILL_QUALITY);
    if (picture === 'moving') await encode(frames, join(NEWS, pictureOf(id, dark, true)), MOVING_QUALITY);
  } finally {
    await rm(work, { recursive: true });
  }
}

if (import.meta.main) {
  const wanted = process.argv.slice(2);
  const pictured = (await readNews()).filter(
    (n) => n.picture && (wanted.length === 0 || wanted.includes(n.id)),
  );
  const missing = wanted.filter((id) => !pictured.some((n) => n.id === id));
  if (missing.length > 0) throw new Error(`No entry with a picture: ${missing.join(', ')}`);
  const waiting = pictured.flatMap((entry) => [false, true].map((dark) => () => picture(entry, dark)));
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) await next();
  };
  const ends = await Promise.allSettled(Array.from({ length: AT_ONCE }, work));
  for (const end of ends) if (end.status === 'rejected') throw end.reason;
}
