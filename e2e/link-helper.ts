import { appendFileSync, readFileSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Stands in for desktop/native/link.m, which only runs on a Mac: `kept` is what it reads, `opened` what it was asked for. */
const home = process.env.LINKS_HOME ?? '';
const mark = join(home, `on-${process.pid}`);
let told = '';

const say = (message: object) => {
  const body = Buffer.from(JSON.stringify(message));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([length, body]));
};
const tell = () => {
  const text = readFileSync(join(home, 'kept'), 'utf8');
  if (!text || text === told) return;
  told = text;
  say(JSON.parse(text).message);
};

writeFileSync(mark, '');
tell();
watch(home, tell);

let have = Buffer.alloc(0);
process.stdin.on('data', (data: Buffer) => {
  have = Buffer.concat([have, data]);
  while (have.length >= 4 && have.length >= 4 + have.readUInt32LE(0)) {
    const end = 4 + have.readUInt32LE(0);
    const { id, url } = JSON.parse(have.subarray(4, end).toString());
    have = have.subarray(end);
    const { refuses } = JSON.parse(readFileSync(join(home, 'kept'), 'utf8'));
    if (!refuses) appendFileSync(join(home, 'opened'), `${url}\n`);
    say({ id, opened: !refuses });
  }
});
process.stdin.on('end', () => {
  unlinkSync(mark);
  process.exit();
});
