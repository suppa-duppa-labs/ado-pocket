import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { ASKED_AT, PROJECT_NAME } from './fake-ado';

export const GOOD_TOKEN = 'made-up-token-of-acme';

export const TENANT = '99999999-9999-4999-8999-999999999999';

const AZ = `#!/bin/sh
signed="$AZURE_CONFIG_DIR/signed-in"
echo "$@" >> "$FAKE_LOG"
case "$1 $2" in
  "login "*) mkdir -p "$AZURE_CONFIG_DIR"; [ ! -e "$FAKE_REFUSE" ] || exit 1
    sh -c 'touch "$1.asked"; sleep "\${FAKE_LOGIN_SECONDS:-0}"; touch "$1"' python "$signed"; exit $? ;;
  "account list") if [ -e "$signed" ]; then echo '["${TENANT}"]'; else echo '[]'; fi ;;
  "account show") [ -e "$signed" ] || exit 1; echo '${TENANT}' ;;
  "account clear") rm -f "$signed" ;;
  "account get-access-token")
    [ -e "$signed" ] || { echo "Please run 'az login' to setup account." >&2; exit 1; }
    echo '{"accessToken":"fake","expires_on":4102444800}' ;;
esac
`;
const TAILSCALE = `#!/bin/sh
echo "tailscale $@" >> "$FAKE_LOG"
case "$1 $2" in
  "status --json") echo '{"BackendState":"Running","CertDomains":["laptop.example.ts.net"]}' ;;
  "serve status") echo '{"TCP":{"8960":{"HTTPS":true}},"Web":{"laptop.example.ts.net:8960":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}' ;;
esac
`;

export const networkAddress = () =>
  Object.values(networkInterfaces())
    .flat()
    .find((a) => a?.family === 'IPv4' && !a.internal)?.address;

/** The parts of Microsoft around one organization: its address, who the person is, and the programs that ask. */
export function createFakeMicrosoft(dir: string, ado: string) {
  const bin = join(dir, 'bin');
  const log = join(dir, 'programs.log');
  mkdirSync(bin, { recursive: true });
  for (const [name, text] of [
    ['az', AZ],
    ['tailscale', TAILSCALE],
  ] as const) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: Number(process.env.FAKE_MICROSOFT_PORT || 0),
    async fetch(request) {
      const url = new URL(request.url);
      const authorization = request.headers.get('authorization');
      const known = authorization === 'Bearer fake' || authorization === `Basic ${btoa(`:${GOOD_TOKEN}`)}`;
      if (url.pathname === '/_apis/profile/profiles/me') return Response.json({ id: 'sam' });
      if (url.pathname === '/_apis/accounts') {
        return Response.json({ value: [{ accountName: 'acme' }, { accountName: 'other' }] });
      }
      const [, organization = '', ...rest] = url.pathname.split('/');
      const headers = { 'x-vss-resourcetenant': TENANT };
      if (!['acme', 'other'].includes(organization)) return new Response('', { status: 404 });
      if (!known) return new Response('', { status: 401, headers });
      if (rest.join('/') === '_apis/projects') {
        const names = organization === 'acme' ? [PROJECT_NAME, 'Archive'] : [];
        return Response.json({
          value: names.map((name, i) => ({
            id: `${i}aaaaaaa-0000-4000-8000-000000000000`,
            name,
            state: 'wellFormed',
          })),
        });
      }
      return fetch(`${ado}/${rest.join('/')}${url.search}`, {
        method: request.method,
        headers: {
          ...Object.fromEntries(request.headers),
          authorization: 'Bearer fake',
          [ASKED_AT]: `${url.origin}/${organization}`,
        },
        body: request.body,
      });
    },
  });
  const url = `http://127.0.0.1:${server.port}`;
  const refuse = join(dir, 'refuse');
  return {
    url,
    bin,
    env: { AZURE_DEVOPS_URL: url, AZURE_PROFILES_URL: url, FAKE_LOG: log, FAKE_REFUSE: refuse },
    log: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    stop: () => server.stop(true),
  };
}
