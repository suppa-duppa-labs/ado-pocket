import { join } from 'node:path';
import { openAccess } from '../server/front/access';
import type { NewSpace, SignInAnswer, SignInPrompt, Space } from '../shared/types';
import { signIn } from './session';
import type { World } from './world';

type Options = {
  world: World;
  dir: string;
  /** The organization of the first space, which Sam opens with the Azure CLI sign-in of the server. */
  organization?: string;
  port?: number;
  /** Where a browser finds it. */
  origin?: string;
  env?: Record<string, string>;
};
export type Server = Awaited<ReturnType<typeof startServer>>;

/** Starts the real server in a process of its own, in a made-up world, with someone signed in to it. */
export async function startServer(options: Options) {
  const { world, dir, organization = 'northwind', port = 0, env = {} } = options;
  const { origin = 'https://pocket.example' } = options;
  const spec = world.cast.organizations[organization];
  if (!spec) throw new Error(`There is no organization ${organization}`);
  const azure = join(world.dir, 'server-azure', organization);
  if (!(await Bun.file(join(azure, 'signed-in')).exists())) world.signInAt(azure, 'sam');
  const access = openAccess(dir);
  const cookie = signIn(access);
  access.close();
  const server = Bun.spawn(['bun', join(import.meta.dir, '../server/index.ts')], {
    stdout: 'pipe',
    stderr: 'inherit',
    env: {
      ...world.env,
      ...{ DATA_DIR: dir, PORT: String(port), ORIGIN: origin, AZURE_CONFIG_DIR: azure },
      ...{ ADO_ORG_URL: world.organizationUrl(organization), ADO_PROJECT: spec.project },
      ...env,
    },
  });
  process.prependListener('exit', () => server.kill());
  const line = new TextDecoder().decode((await server.stdout.getReader().read()).value);
  const url = /listening on (\S+?)\/?\n/.exec(line)?.[1];
  if (!url) throw new Error(`The server said: ${line}`);
  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${url}/api${path}`, {
      method,
      headers: { cookie, origin, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  async function ok<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await send(method, path, body);
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<T>;
  }
  return {
    url,
    cookie,
    send,
    ok,
    /** Signs that person in with a code and answers the account. */
    async signIn(person: string, body: object = {}): Promise<string> {
      const { id, code } = await ok<SignInPrompt>('POST', '/accounts/sign-in', body);
      world.answer(code, person);
      const answer = await ok<SignInAnswer>('GET', `/accounts/sign-in/${id}`);
      if (answer.state !== 'done') throw new Error(`The sign-in ended as ${answer.state}`);
      return answer.account;
    },
    addSpace(account: string, of: string): Promise<Space> {
      const space: NewSpace = { account, organization: of, project: world.projectIdOf(of) };
      return ok<Space>('POST', '/spaces', space);
    },
    async close() {
      server.kill();
      await server.exited;
    },
  };
}
