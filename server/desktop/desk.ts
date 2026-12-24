import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { BrowserSignIn, DesktopState, PhoneWay } from '../../shared/types';
import type { Access } from '../access';
import { type Env, sameOriginOnly } from '../auth';
import { cliInstalled, SignInNeeded, signInWithBrowser, signOut, stopAzureCli, tenants } from '../azure-cli';
import { type Account, AccountError, organizationName, organizations } from './accounts';
import type { createPhone } from './phone';

type Deps = {
  access: Access;
  account: Account | null;
  phone: ReturnType<typeof createPhone>;
  forgetProjects: () => Promise<void>;
};

const ANSWER_WITHIN_MS = 20_000;
const refuse = (message: string) => new HTTPException(400, { message });

async function gitInstalled(): Promise<boolean> {
  if (process.platform !== 'darwin') return true;
  if (Bun.which('git', { PATH: process.env.PATH }) !== '/usr/bin/git') return true;
  return (await Bun.spawn(['xcode-select', '-p'], { stdout: 'ignore', stderr: 'ignore' }).exited) === 0;
}

/** What the Mac app needs before a project is open, and what only it may do. */
export function createDesk({ access, account, phone, forgetProjects }: Deps) {
  const desk = new Hono<Env>().basePath('/api/desktop');
  desk.use(sameOriginOnly);
  desk.onError((e, c) => {
    if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
    if (e instanceof SignInNeeded) return c.json({ error: e.message }, 409);
    if (!(e instanceof AccountError)) console.error(e);
    return c.json({ error: e.message }, 502);
  });

  desk.get('/state', async (c) => {
    const cli = cliInstalled();
    const state: DesktopState = { cli, git: await gitInstalled() };
    return c.json(state);
  });
  desk.post('/tools', async (c) => {
    await Bun.spawn(['xcode-select', '--install'], { stdout: 'ignore', stderr: 'ignore' }).exited;
    return c.json({ ok: true });
  });

  let signing: { stop: AbortController; result: Promise<BrowserSignIn> } | null = null;
  desk.post('/sign-in', async (c) => {
    const { tenant } = await c.req.json<{ tenant?: string | null }>();
    if (tenant && !/^[0-9a-f-]{36}$/i.test(tenant)) throw refuse('That is not a directory');
    if (!cliInstalled()) throw refuse('The Azure CLI is not installed');
    signing?.stop.abort();
    const stop = new AbortController();
    const result = signInWithBrowser(tenant ?? null, stop.signal).then(
      (): BrowserSignIn => ({ state: 'done' }),
      (): BrowserSignIn => ({ state: 'failed' }),
    );
    signing = { stop, result };
    return c.json({ ok: true });
  });
  desk.get('/sign-in', async (c) => {
    const waiting = Bun.sleep(ANSWER_WITHIN_MS).then((): BrowserSignIn => ({ state: 'waiting' }));
    return c.json(signing ? await Promise.race([signing.result, waiting]) : { state: 'failed' });
  });
  desk.delete('/sign-in', (c) => {
    signing?.stop.abort();
    signing = null;
    return c.json({ ok: true });
  });
  desk.post('/sign-out', async (c) => {
    access.disconnectAll();
    await phone.stop();
    await forgetProjects();
    await stopAzureCli();
    if (cliInstalled()) await signOut();
    return c.json({ ok: true });
  });

  desk.post('/projects', async (c) => {
    const { token, organization } = await c.req.json<{ token?: string; organization?: string }>();
    const named = organization ? organizationName(organization) : null;
    if (organization && !named) throw refuse('That is not the name of an organization');
    if (token) {
      if (!named) throw refuse('Enter the organization');
      return c.json({
        organizations: await organizations({ kind: 'token', organization: named, token }, null),
      });
    }
    if (account?.kind === 'token') return c.json({ organizations: await organizations(account, null) });
    if ((await tenants()).length === 0) throw new SignInNeeded('Sign in with Microsoft again');
    return c.json({ organizations: await organizations({ kind: 'microsoft' }, named) });
  });

  desk.get('/phone', async (c) => c.json(await phone.state()));
  desk.put('/phone', async (c) => {
    const { way } = await c.req.json<{ way: PhoneWay | null }>();
    if (way) await phone.start(way);
    else await phone.stop();
    return c.json(await phone.state());
  });
  desk.post('/phone/invitation', (c) => {
    const invitation = phone.invite();
    return invitation ? c.json(invitation) : c.json({ error: 'Turn on phone access first' }, 409);
  });
  desk.delete('/phone/devices/:id', async (c) => {
    access.removeSession(c.req.param('id'));
    return c.json(await phone.state());
  });

  return desk;
}
