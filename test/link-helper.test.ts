import { afterEach, beforeEach, expect, test } from 'bun:test';
import { copyFile, mkdir, mkdtemp, readdir, realpath, rename, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HELPER = process.env.HELPER ?? '';
const on = test.skipIf(!HELPER);

type Message = { id?: number; opened?: boolean; removed?: boolean; patterns?: string[] };
let room: string;
let home: string;
let helper: string;

beforeEach(async () => {
  room = await realpath(await mkdtemp(join(tmpdir(), 'link-helper-')));
  home = join(room, 'Library/Application Support/ADO Pocket');
  helper = join(room, 'Contents/Helpers/ado-pocket-link');
  await mkdir(home, { recursive: true });
  await mkdir(join(room, 'Contents/Helpers'), { recursive: true });
  if (HELPER) await copyFile(HELPER, helper);
});
afterEach(() => rm(room, { recursive: true }));

const keep = async (kept: { patterns: string[]; off: string[] }) => {
  await Bun.write(join(home, 'browsers.json.new'), JSON.stringify(kept));
  await rename(join(home, 'browsers.json.new'), join(home, 'browsers.json'));
};
const marks = () => readdir(join(home, 'browsers')).catch(() => []);

function start() {
  const running = Bun.spawn([helper, 'chrome-extension://somebody/'], {
    env: { HOME: room },
    stdin: 'pipe',
    stdout: 'pipe',
  });
  const reader = running.stdout.getReader();
  let have = Buffer.alloc(0);
  const hears = async (): Promise<Message> => {
    while (have.length < 4 || have.length < 4 + have.readUInt32LE(0)) {
      const { value, done } = await reader.read();
      if (done) throw new Error('The helper ended');
      have = Buffer.concat([have, value]);
    }
    const end = 4 + have.readUInt32LE(0);
    const message = JSON.parse(have.subarray(4, end).toString());
    have = have.subarray(end);
    return message;
  };
  const says = (message: Message & { url?: string }) => {
    const body = Buffer.from(JSON.stringify(message));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(body.length);
    running.stdin.write(Buffer.concat([length, body]));
    running.stdin.flush();
  };
  return { running, hears, says };
}

on('the browser hears what the app shows, now and after a change, and that it is off', async () => {
  await keep({ patterns: ['a\\/b'], off: ['com.google.Chrome'] });
  const { running, hears } = start();
  expect(await hears()).toEqual({ patterns: ['a\\/b'] });
  await keep({ patterns: ['c'], off: [] });
  expect(await hears()).toEqual({ patterns: ['c'] });
  await keep({ patterns: ['c'], off: ['unknown'] });
  expect(await hears()).toEqual({ removed: true });
  running.stdin.end();
  await running.exited;
});

on('a mark says that a browser is connected, and goes with it', async () => {
  await keep({ patterns: [], off: [] });
  const { running, hears } = start();
  await hears();
  expect(await marks()).toEqual([`unknown.${running.pid}`]);
  running.stdin.end();
  expect(await running.exited).toBe(0);
  expect(await marks()).toEqual([]);
});

on('a link stays in the browser when it is not of Azure DevOps or the app is gone', async () => {
  await keep({ patterns: [], off: [] });
  const { running, hears, says } = start();
  await hears();
  says({ id: 1, url: 'https://example.com/acme/_workitems/edit/1' });
  expect(await hears()).toEqual({ id: 1, opened: false });
  says({ id: 2, url: 'file:///dev.azure.com/acme' });
  expect(await hears()).toEqual({ id: 2, opened: false });
  const moved = `${room}-moved`;
  await rename(room, moved);
  room = moved;
  says({ id: 3, url: 'https://dev.azure.com/acme/_workitems/edit/1' });
  expect(await hears()).toEqual({ id: 3, opened: false });
  running.stdin.end();
  await running.exited;
});

on('the helper of an earlier version makes way for the next', async () => {
  await keep({ patterns: ['a'], off: [] });
  const { running, hears } = start();
  await hears();
  await utimes(helper, new Date(0), new Date(0));
  await keep({ patterns: ['b'], off: [] });
  expect(await running.exited).toBe(0);
  expect(await marks()).toEqual([]);
});
