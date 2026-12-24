import type { AzureOrganization } from '../../shared/types';
import { accessToken, basic, SignInNeeded, tenants } from '../azure-cli';

export type Account = { kind: 'microsoft' } | { kind: 'token'; organization: string; token: string };
type Page<T> = { value: T[] };

const DEVOPS = process.env.AZURE_DEVOPS_URL ?? 'https://dev.azure.com';
const PROFILES = process.env.AZURE_PROFILES_URL ?? 'https://app.vssps.visualstudio.com';
const NO_TENANT = '00000000-0000-0000-0000-000000000000';
const NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

export class AccountError extends Error {}

export const organizationUrl = (name: string) => `${DEVOPS}/${name}`;

export function organizationName(typed: string): string | null {
  const text = typed
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^[^/]*@/, '');
  const [host = '', first = ''] = text.split('/');
  const name = /^dev\.azure\.com$/i.test(host) ? first : host.replace(/\.visualstudio\.com$/i, '');
  return NAME.test(name) ? name : null;
}

async function get<T>(url: string, authorization: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Authorization: authorization,
      Accept: 'application/json',
      'X-TFS-FedAuthRedirect': 'Suppress',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  });
  if ([203, 302, 401].includes(response.status)) throw new SignInNeeded('Sign in with Microsoft again');
  if (!response.ok) throw new AccountError(`Azure DevOps returned an error (${response.status})`);
  return response.json() as Promise<T>;
}

async function tenantOf(organization: string): Promise<string | null> {
  const response = await fetch(`${organizationUrl(organization)}/_apis/connectionData`, {
    headers: { 'X-TFS-FedAuthRedirect': 'Suppress' },
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) throw new AccountError(`There is no organization called ${organization}`);
  const tenant = response.headers.get('x-vss-resourcetenant');
  return tenant && tenant !== NO_TENANT ? tenant : null;
}

async function projects(name: string, authorization: string): Promise<AzureOrganization['projects']> {
  const { value } = await get<Page<{ id: string; name: string; state: string }>>(
    `${organizationUrl(name)}/_apis/projects?$top=1000&api-version=7.1`,
    authorization,
  );
  return value
    .filter((p) => p.state === 'wellFormed')
    .map((p) => ({ id: p.id, name: p.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

async function reachable(name: string): Promise<AzureOrganization> {
  const tenant = await tenantOf(name);
  try {
    const { value } = await accessToken(tenant);
    return { name, tenant, signIn: false, projects: await projects(name, `Bearer ${value}`) };
  } catch (e) {
    if (e instanceof SignInNeeded) return { name, tenant, signIn: true, projects: [] };
    throw e;
  }
}

async function namesIn(tenant: string): Promise<string[]> {
  const authorization = `Bearer ${(await accessToken(tenant)).value}`;
  const { id } = await get<{ id: string }>(
    `${PROFILES}/_apis/profile/profiles/me?api-version=7.1`,
    authorization,
  );
  const accounts = await get<Page<{ accountName: string }>>(
    `${PROFILES}/_apis/accounts?memberId=${id}&api-version=7.1`,
    authorization,
  );
  return accounts.value.map((a) => a.accountName);
}

export async function organizations(account: Account, named: string | null): Promise<AzureOrganization[]> {
  if (account.kind === 'token') {
    const name = account.organization;
    try {
      return [{ name, tenant: null, signIn: false, projects: await projects(name, basic(account.token)) }];
    } catch (e) {
      if (e instanceof SignInNeeded) throw new AccountError(`${name} does not accept that access token`);
      throw e;
    }
  }
  if (named) return [await reachable(named)];
  const found = await Promise.allSettled((await tenants()).map(namesIn));
  const names = [...new Set(found.flatMap((f) => (f.status === 'fulfilled' ? f.value : [])))].sort();
  const failed = found.find((f) => f.status === 'rejected');
  if (names.length === 0 && failed) throw failed.reason;
  const all = await Promise.allSettled(names.map(reachable));
  return all.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
}
