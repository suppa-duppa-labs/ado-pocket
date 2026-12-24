import { ado, origin } from '../test/env';
import '../server/index';
import { openAccess } from '../server/access';
import { forgetPermissions } from '../server/ado/permissions';
import { config } from '../server/config';
import { signIn } from '../test/session';

if (config.adoBase !== ado.url || config.adoToken !== 'fake')
  throw new Error('Tests must use the fake server');

const access = openAccess(config.dataDir);
Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.CONTROL_PORT),
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/session') return new Response(signIn(access));
    if (url.pathname === '/setup-link')
      return new Response(`${origin}/setup#${access.get('setupCode') ?? ''}`);
    if (url.pathname === '/deny') {
      ado.state.denied = new Set(url.searchParams.getAll('permission').map(Number));
      forgetPermissions();
    }
    if (url.pathname === '/writes') return Response.json(ado.state.writes);
    if (url.pathname === '/pr') return Response.json(ado.state.prs.get(Number(url.searchParams.get('id'))));
    return new Response('ok');
  },
});
