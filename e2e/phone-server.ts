import { join } from 'node:path';
import { signInOn, startEngine } from '../test/engine';
import { ado, root } from '../test/env';
import { PROJECT_NAME } from '../test/fake-ado';
import { createFakeMicrosoft, networkAddress, TENANT } from '../test/fake-microsoft';
import { addManyPrs } from '../test/many-prs';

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
    former: { kind: 'microsoft', organization: 'acme', tenant: TENANT, id: 'shop', name: PROJECT_NAME },
  },
});
await signInOn(engine, { account: 'first' });
const { address } = await engine.ok<{ address: string }>('PUT', '/desktop/phone', { way: 'wifi' });
const url = `http://${networkAddress()}:${new URL(address).port}`;

Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.CONTROL_PORT),
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/address') return new Response(url);
    if (pathname === '/many') {
      addManyPrs(ado);
      await engine.ok('POST', '/refresh');
    }
    if (pathname === '/code') {
      const { code } = await engine.ok<{ code: string }>('POST', '/desktop/phone/invitation');
      return new Response(code);
    }
    return new Response('ok');
  },
});
