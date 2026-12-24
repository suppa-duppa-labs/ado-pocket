import { ado } from './client';

const GIT = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87';
const BUILD = '33344d9c-fc72-4d6f-aba5-fa317101a7e9';
const FRESH_MS = 10 * 60_000;

const permissions = {
  contribute: { securityNamespaceId: GIT, permissions: 4 },
  editPrs: { securityNamespaceId: GIT, permissions: 16384 },
  bypassPolicies: { securityNamespaceId: GIT, permissions: 32768 },
  queueRuns: { securityNamespaceId: BUILD, permissions: 128 },
  stopRuns: { securityNamespaceId: BUILD, permissions: 512 },
};
export type Permission = keyof typeof permissions;
type Ask = { permission: Permission; token: string };

const known = new Map<string, { at: number; allowed: boolean }>();
export const forgetPermissions = () => known.clear();
const keyOf = ({ permission, token }: Ask) => `${permission} ${token}`;

export const branchToken = (projectId: string, repoId: string, branch: string) =>
  `repoV2/${projectId}/${repoId}/refs/heads/${branch
    .split('/')
    .map((part) => Buffer.from(part, 'utf16le').toString('hex'))
    .join('/')}`;

export const pipelineToken = (projectId: string, pipeline: { id: number; path?: string }) =>
  [projectId, ...(pipeline.path ?? '').split('\\').filter(Boolean), pipeline.id].join('/');

export async function allowed(asks: Ask[]): Promise<boolean[]> {
  const stale = asks.filter((a) => Date.now() - (known.get(keyOf(a))?.at ?? 0) > FRESH_MS);
  if (stale.length > 0) {
    const { evaluations } = await ado<{ evaluations: { value: boolean }[] }>(
      '_apis/security/permissionevaluationbatch',
      {
        method: 'POST',
        body: {
          alwaysAllowAdministrators: false,
          evaluations: stale.map(({ permission, token }) => ({ ...permissions[permission], token })),
        },
      },
    );
    stale.forEach((a, i) => {
      known.set(keyOf(a), { at: Date.now(), allowed: evaluations[i]?.value === true });
    });
  }
  return asks.map((a) => known.get(keyOf(a))?.allowed ?? false);
}
