import { join } from 'node:path';
import { startEngine } from '../test/engine';
import { ado, root } from '../test/env';
import { PROJECT_NAME } from '../test/fake-ado';
import { createFakeMicrosoft, networkAddress, TENANT } from '../test/fake-microsoft';

const microsoft = createFakeMicrosoft(join(root, 'microsoft'), ado.url);
const engine = await startEngine({
  home: join(root, 'home'),
  web: join(import.meta.dir, '../dist'),
  env: {
    ...microsoft.env,
    PATH: `${microsoft.bin}:${process.env.PATH}`,
    GIT_BASE: `file://${root}`,
    WATCH: 'off',
  },
  settings: {
    account: { kind: 'microsoft' },
    project: { organization: 'acme', tenant: TENANT, id: 'shop', name: PROJECT_NAME },
  },
});
await engine.ok('POST', '/desktop/sign-in', {});
await engine.ok('GET', '/desktop/sign-in');
const { address } = await engine.ok<{ address: string }>('PUT', '/desktop/phone', { way: 'wifi' });
const url = `http://${networkAddress()}:${new URL(address).port}`;

Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.CONTROL_PORT),
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/address') return new Response(url);
    if (pathname === '/code') {
      const { code } = await engine.ok<{ code: string }>('POST', '/desktop/phone/invitation');
      return new Response(code);
    }
    return new Response('ok');
  },
});
