import { timingSafeEqual } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { PhoneWay } from '../../shared/types';
import { openAccess } from '../access';
import { stopAzureCli } from '../azure-cli';
import { type Account, organizationUrl } from './accounts';
import { createDesk } from './desk';
import { createPhone } from './phone';

type Settings = {
  home: string;
  web: string;
  session: string;
  account: Account | null;
  project: { organization: string; tenant: string | null; id: string; name: string } | null;
  phone: PhoneWay | null;
};

const input = Bun.stdin.stream().pipeThrough(new TextDecoderStream()).getReader();
let typed = '';
while (!typed.includes('\n')) {
  const { value, done } = await input.read();
  if (done) process.exit(2);
  typed += value;
}
const { home, web, session, account, project, phone: way } = JSON.parse(typed) as Settings;

Object.assign(process.env, {
  PATH: [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
    .filter(Boolean)
    .join(':'),
  AZURE_CONFIG_DIR: join(home, 'azure'),
  AZURE_CORE_LOGIN_EXPERIENCE_V2: 'off',
  AZURE_CORE_COLLECT_TELEMETRY: 'no',
});

const access = openAccess(home);

async function openProject() {
  if (!project || !account) return null;
  const { organization, tenant, id, name } = project;
  Object.assign(process.env, {
    ADO_ORG_URL: organizationUrl(organization),
    ADO_PROJECT: name,
    DATA_DIR: join(home, 'projects', id),
    ...(account.kind === 'token' ? { ADO_PAT: account.token } : { AZURE_TENANT: tenant ?? '' }),
  });
  const { startService } = await import('../service');
  return startService({ access, distDir: web, signIn: 'code' });
}

const service = await openProject();
const phone = createPhone(access, (request, origin) =>
  service ? service.app.fetch(request, { origin }) : new Response('Not found', { status: 404 }),
);
const desk = createDesk({
  access,
  account,
  phone,
  async forgetProjects() {
    await service?.stop();
    await rm(join(home, 'projects'), { recursive: true, force: true });
  },
});

const wanted = Buffer.from(`ado_pocket=${session}`);
const fromTheApp = (request: Request) => {
  const given = Buffer.from(request.headers.get('cookie') ?? '');
  return given.length === wanted.length && timingSafeEqual(given, wanted);
};

const server: Bun.Server<undefined> = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  idleTimeout: 0,
  maxRequestBodySize: 30 * 1024 * 1024,
  fetch(request) {
    if (!fromTheApp(request)) return new Response('Not found', { status: 404 });
    const env = { origin: `http://127.0.0.1:${server.port}`, local: true };
    if (new URL(request.url).pathname.startsWith('/api/desktop/')) return desk.fetch(request, env);
    return service ? service.app.fetch(request, env) : new Response('Not found', { status: 404 });
  },
});

if (service && way)
  await phone.start(way).catch((e: Error) => console.error('phone access failed:', e.message));
process.stdout.write(`${JSON.stringify({ port: server.port })}\n`);

while (!(await input.read()).done);
await Promise.all([phone.stop(), stopAzureCli()]);
server.stop(true);
await service?.stop();
access.close();
process.exit(0);
