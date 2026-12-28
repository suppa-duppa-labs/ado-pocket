import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as costumes from './costumes';
import { ASKED_AT, createFakeAdo, PROJECT_NAME } from './fake-ado';

/** Someone with a Microsoft account. */
export type Member = { id: string; name: string; email: string; tenant: string; organizations: string[] };
/** Whoever made the access tokens of an organization; every token that starts with `prefix` is one of them. */
export type TokenOwner = { name: string; prefix: string };
/**
 * What an organization shows in place of the texts and names that every one of them is made with. It dresses the
 * answers of its Azure DevOps, and project names in what it is asked are undressed again.
 */
export type Costume = [plain: string, dressed: string][];
export type OrganizationSpec = {
  tenant: string;
  project: string;
  /** Projects that are listed and hold nothing. */
  empty?: string[];
  tokens?: TokenOwner;
  costume?: Costume;
};
export type Cast = { people: Member[]; organizations: Record<string, OrganizationSpec> };

type Session = { person: Member; expired: boolean };
type SignIn = { answer: PromiseWithResolvers<Session | null>; code: string };
type Organization = OrganizationSpec & {
  name: string;
  root: string;
  projectId: string;
  ado: ReturnType<typeof createFakeAdo>;
};
type Who = { name: string };

const ME = 'Sam Reid - Acme';
const PROJECT = '11111111-1111-4111-8111-111111111111';
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
const FOREVER = 4102444800;
/** All that anything in this world can start, so that nothing falls back on a real `az` once its folder is gone. */
const PROGRAMS = ['bun', 'cat', 'curl', 'git', 'mkdir', 'rm', 'sh'];

const northwind = '10000000-0000-4000-8000-000000000001';
const lakeside = '10000000-0000-4000-8000-000000000002';

/** Two people who share an organization, a third organization with access tokens, and one project name twice. */
export const CAST: Cast = {
  people: [
    {
      ...{ id: 'sam', name: 'Sam Reid', email: 'sam.reid@northwind.example' },
      ...{ tenant: northwind, organizations: ['northwind', 'tailspin'] },
    },
    {
      ...{ id: 'kim', name: 'Kim Osei', email: 'kim.osei@tailspin.example' },
      ...{ tenant: lakeside, organizations: ['tailspin'] },
    },
  ],
  organizations: {
    northwind: { tenant: northwind, project: 'Web Shop', empty: ['Archive'], costume: costumes.northwind },
    tailspin: { tenant: lakeside, project: 'Web Shop', costume: costumes.tailspin },
    lakeside: {
      tenant: lakeside,
      project: 'Library',
      costume: costumes.lakeside,
      tokens: { name: 'Noor Haddad', prefix: 'lakeside-' },
    },
  },
};

const refused = (status: number, tenant: string) =>
  new Response('', { status, headers: { 'x-vss-resourcetenant': tenant } });

/** The `az` of this world. It works only in folders of its own, so it never replaces a sign-in of this computer. */
const az = (dir: string, within: string, world: string, page: string) => `#!/bin/sh
echo "$@" >> "${dir}/az.log"
case "$AZURE_CONFIG_DIR/" in "${within}"/*) ;; *) echo "this az only works inside ${within}" >&2; exit 97 ;; esac
file="$AZURE_CONFIG_DIR/signed-in"
ask() { curl -s -f --noproxy '*' "$@"; }
expired() { echo "AADSTS700082: The refresh token has expired. Please run 'az login'." >&2; exit 1; }
case "$1 $2" in
  "login "*)
    code=$(ask -X POST "${world}/sign-ins") || exit 1
    case " $* " in
      *" --use-device-code "*) echo "To sign in, use a web browser to open the page ${page} and enter the code $code to authenticate." >&2 ;;
      *) ask -X POST "${world}/sign-ins/$code/browser" > /dev/null || exit 1 ;;
    esac
    session=$(ask "${world}/sign-ins/$code") || exit 1
    mkdir -p "$AZURE_CONFIG_DIR" && echo "$session" > "$file" ;;
  "account list") if [ -e "$file" ]; then ask "${world}/sessions/$(cat "$file")/tenants"; else echo '[]'; fi ;;
  "account show")
    [ -e "$file" ] || exit 1
    case " $* " in *" user.name "*) ask "${world}/sessions/$(cat "$file")/email" ;; *) ask "${world}/sessions/$(cat "$file")/tenant" ;; esac ;;
  "account clear") rm -f "$file" ;;
  "account get-access-token") [ -e "$file" ] || expired; ask "${world}/sessions/$(cat "$file")/token" || expired ;;
  *) echo "this az does not know: $*" >&2; exit 2 ;;
esac
`;

type Options = {
  dir: string;
  /** The folder around everything that may sign in here; the one around `dir` unless given. */
  within?: string;
  cast?: Cast;
  /** Where a browser finds the page that asks for the code of a sign-in; it goes into what `az` says. */
  signInPage?: string;
};

export type World = ReturnType<typeof createWorld>;

/** Microsoft, Azure DevOps and the Azure CLI, all made up, for more than one account and organization. */
export function createWorld(options: Options) {
  const { dir, within = dirname(dir), cast = CAST } = options;
  const { signInPage = 'https://microsoft.example/device' } = options;
  const sessions = new Map<string, Session>();
  const signIns = new Map<string, SignIn>();
  const deadTokens = new Set<string>();
  let inBrowser: string | null = cast.people[0]?.id ?? null;
  mkdirSync(dir, { recursive: true });

  const organizations = new Map<string, Organization>(
    Object.entries(cast.organizations).map(([name, spec], i) => {
      const root = join(dir, 'organizations', name);
      mkdirSync(root, { recursive: true });
      const projectId = `${i}${PROJECT.slice(1)}`;
      return [name, { ...spec, name, root, projectId, ado: createFakeAdo(root) }];
    }),
  );

  const newSession = (person: Member) => {
    const id = randomBytes(12).toString('hex');
    const session = { person, expired: false };
    sessions.set(id, session);
    return { id, session };
  };

  function whoAsks(authorization: string, organization: Organization | null): Who | 'expired' | null {
    const [kind, value = ''] = authorization.split(' ');
    if (kind === 'Bearer') {
      const session = sessions.get(value);
      if (!session) return null;
      if (session.expired) return 'expired';
      const { person } = session;
      return !organization || person.organizations.includes(organization.name) ? person : null;
    }
    const token = kind === 'Basic' ? atob(value).replace(/^:/, '') : '';
    const { tokens } = organization ?? {};
    if (!tokens || !token.startsWith(tokens.prefix)) return null;
    return deadTokens.has(token) ? 'expired' : tokens;
  }

  /** Longer texts first, so that a name inside a sentence does not spoil the sentence. */
  const costumeOf = (o: Organization, who: Who): Costume =>
    [
      ...(o.costume ?? []),
      [PROJECT_NAME, o.project] as [string, string],
      [PROJECT, o.projectId] as [string, string],
      [ME, who.name] as [string, string],
    ].sort(([a], [b]) => b.length - a.length);
  const swap = (text: string, pairs: Costume) =>
    pairs.reduce((now, [from, to]) => now.replaceAll(from, to), text);

  async function repository(o: Organization, rest: string[], request: Request, search: string) {
    const git = Bun.spawn(['git', 'http-backend'], {
      stdin: request.body ? new Uint8Array(await request.arrayBuffer()) : 'ignore',
      stdout: 'pipe',
      stderr: 'inherit',
      env: {
        ...{ PATH: process.env.PATH, GIT_PROJECT_ROOT: o.root, GIT_HTTP_EXPORT_ALL: '1' },
        ...{ PATH_INFO: `/${rest.join('/')}`, QUERY_STRING: search.slice(1), REQUEST_METHOD: request.method },
        CONTENT_TYPE: request.headers.get('content-type') ?? '',
        HTTP_CONTENT_ENCODING: request.headers.get('content-encoding') ?? '',
        GIT_PROTOCOL: request.headers.get('git-protocol') ?? '',
        GIT_CONFIG_COUNT: '2',
        ...{ GIT_CONFIG_KEY_0: 'uploadpack.allowAnySHA1InWant', GIT_CONFIG_VALUE_0: 'true' },
        ...{ GIT_CONFIG_KEY_1: 'safe.directory', GIT_CONFIG_VALUE_1: '*' },
      },
    });
    const answer = Buffer.from(await new Response(git.stdout).arrayBuffer());
    const split = answer.indexOf('\r\n\r\n');
    const headers = new Headers();
    for (const line of answer.subarray(0, split).toString().split('\r\n')) {
      const [name = '', value = ''] = line.split(/: ?(.*)/);
      headers.set(name, value);
    }
    const status = Number.parseInt(headers.get('status') ?? '200', 10);
    headers.delete('status');
    return new Response(answer.subarray(split + 4), { status, headers });
  }

  async function azureDevOps(
    o: Organization,
    rest: string[],
    request: Request,
    search: string,
    origin: string,
  ) {
    const who = whoAsks(request.headers.get('authorization') ?? '', o);
    if (who === 'expired') return refused(203, o.tenant);
    if (!who) return refused(401, o.tenant);
    if (rest[1] === '_git' && rest.length > 3) return repository(o, rest.slice(2), request, search);
    const projects = [o.project, ...(o.empty ?? [])].map((name, i) => ({
      ...{ name, state: 'wellFormed' },
      id: i === 0 ? o.projectId : `${o.projectId.slice(0, -4)}${String(i).padStart(4, '0')}`,
    }));
    if (rest.join('/') === '_apis/projects') return Response.json({ value: projects });
    for (const { name, id } of projects.slice(1)) {
      const named = [id, encodeURIComponent(name)];
      if (rest.length === 3 && rest[1] === 'projects' && named.includes(rest[2] ?? ''))
        return Response.json({ id, name });
      if (named.includes((rest[1] === 'projects' ? rest[2] : rest[0]) ?? ''))
        return Response.json({ count: 0, value: [] });
    }
    const costume = costumeOf(o, who);
    const undress = [
      [o.project, PROJECT_NAME],
      [encodeURIComponent(o.project), encodeURIComponent(PROJECT_NAME)],
      [o.projectId, PROJECT],
    ] as Costume;
    const written = request.headers.get('content-type')?.includes('json');
    const answer = await fetch(`${o.ado.url}/${swap(rest.join('/') + search, undress)}`, {
      method: request.method,
      headers: {
        ...Object.fromEntries(request.headers),
        authorization: 'Bearer fake',
        [ASKED_AT]: `${origin}/${o.name}`,
      },
      body: request.body && (written ? swap(await request.text(), undress) : await request.arrayBuffer()),
      redirect: 'manual',
    });
    if (!answer.headers.get('content-type')?.includes('json')) return answer;
    const { status, headers } = answer;
    const passed = new Headers(headers);
    passed.delete('content-length');
    return new Response(swap(await answer.text(), costume), { status, headers: passed });
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const { pathname, search, origin } = new URL(request.url);
      const [, first = '', second = '', third = ''] = pathname.split('/');
      if (first === 'sign-ins') {
        if (!second) return new Response(begin());
        const signIn = signIns.get(second);
        if (!signIn) return new Response('', { status: 404 });
        if (third === 'browser') {
          answer(second, inBrowser);
          return new Response('');
        }
        const session = await signIn.answer.promise;
        signIns.delete(second);
        const id = [...sessions].find(([, s]) => s === session)?.[0];
        return new Response(id ?? '', { status: id ? 200 : 403 });
      }
      if (first === 'sessions') {
        const session = sessions.get(second);
        if (!session) return new Response('', { status: 404 });
        if (third === 'email') return new Response(session.person.email);
        if (third === 'tenant') return new Response(session.person.tenant);
        if (third === 'tenants') return Response.json([session.person.tenant]);
        if (session.expired) return new Response('', { status: 401 });
        return Response.json({ accessToken: second, expires_on: FOREVER });
      }
      if (first === '_apis') {
        const who = whoAsks(request.headers.get('authorization') ?? '', null);
        if (who === 'expired' || !who) return refused(401, '');
        const person = who as Member;
        if (second === 'profile') return Response.json({ id: person.id });
        return Response.json({ value: person.organizations.map((accountName) => ({ accountName })) });
      }
      const organization = organizations.get(first);
      if (!organization) return new Response('', { status: 404 });
      return azureDevOps(organization, pathname.split('/').slice(2), request, search, origin);
    },
  });
  const url = `http://127.0.0.1:${server.port}`;

  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  for (const name of PROGRAMS) {
    const found = name === 'bun' ? process.execPath : Bun.which(name);
    if (!found) throw new Error(`${name} is not installed`);
    symlinkSync(found, join(bin, name));
  }
  writeFileSync(join(bin, 'az'), az(dir, within, url, signInPage));
  for (const name of ['tailscale', 'open']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 97\n');
  for (const name of ['az', 'tailscale', 'open']) chmodSync(join(bin, name), 0o755);

  function begin(): string {
    const code = Array.from(randomBytes(9), (b) => LETTERS[b % LETTERS.length]).join('');
    signIns.set(code, { code, answer: Promise.withResolvers() });
    return code;
  }
  /** Finishes the sign-in with that code as a person, or refuses it. */
  function answer(code: string, person: string | null): boolean {
    const signIn = signIns.get(code.trim().toUpperCase());
    if (!signIn) return false;
    const member = cast.people.find((p) => p.id === person);
    signIn.answer.resolve(member ? newSession(member).session : null);
    return true;
  }

  return {
    dir,
    url,
    bin,
    cast,
    /** What a server or an engine needs to live in this world, next to settings of its own. */
    env: {
      ...{ PATH: bin, HOME: join(dir, 'home'), GIT_ALLOW_PROTOCOL: 'http' },
      AZURE_DEVOPS_URL: url,
      AZURE_PROFILES_URL: url,
      WATCH: 'off',
    },
    organizationUrl: (name: string) => `${url}/${name}`,
    /** The made-up Azure DevOps behind an organization, whose texts are still plain. */
    adoOf(name: string) {
      const organization = organizations.get(name);
      if (!organization) throw new Error(`There is no organization ${name}`);
      return organization.ado;
    },
    projectIdOf: (name: string) => organizations.get(name)?.projectId ?? '',
    isWaiting: (code: string) => signIns.has(code.trim().toUpperCase()),
    answer,
    /** Who signs in when a program opens the browser of this computer; null refuses. */
    setInBrowser(person: string | null) {
      inBrowser = person;
    },
    /** Puts a sign-in in a folder of the Azure CLI, as if that person had signed in there before. */
    signInAt(folder: string, person: string) {
      const member = cast.people.find((p) => p.id === person);
      if (!member) throw new Error(`There is nobody called ${person}`);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'signed-in'), newSession(member).id);
    },
    /** Every sign-in that this person has now stops working; the next one works again. */
    expire(person: string) {
      for (const session of sessions.values()) if (session.person.id === person) session.expired = true;
    },
    expireToken: (token: string) => deadTokens.add(token),
    /** A token for each organization that has them, and another one once it expired. */
    workingTokens() {
      return Object.entries(cast.organizations).flatMap(([organization, { tokens }]) => {
        if (!tokens) return [];
        let n = 1;
        while (deadTokens.has(`${tokens.prefix}${n}`)) n++;
        return [{ organization, token: `${tokens.prefix}${n}` }];
      });
    },
    stop() {
      for (const { answer } of signIns.values()) answer.resolve(null);
      return server.stop(true);
    },
  };
}
