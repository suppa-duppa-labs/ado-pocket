import { ana, type createFakeAdo, REPO } from './fake-ado';
import type { PushedFile } from './fixture-repo';

const lines = (n: number, word = 'value') =>
  Array.from({ length: n }, (_, i) => `export const ${word}${i} = ${i};\n`).join('');

const changed = (path: string, additions: number, deletions: number) => ({ path, additions, deletions });

const CHANGED = [
  changed('README.md', 2, 0),
  changed('server/agents/assistant.ts', 2, 2),
  changed('server/agents/tools/currencies.ts', 1, 1),
  changed('server/agents/tools/deliveries.ts', 24, 6),
  changed('server/services/baskets.ts', 16, 5),
  changed('server/services/payments/providers/refunds/partial/reasons/refund-reasons.ts', 7, 2),
  changed('server/services/payments/providers/refunds/partial/totals.ts', 4, 4),
  changed('server/services/payments/providers/refunds/refund.ts', 12, 0),
  changed('server/services/payments/receipts.ts', 3, 3),
  changed('server/services/prices.ts', 14, 0),
  changed('server/services/vouchers.ts', 9, 1),
  changed('web/src/components/checkout/address-form-with-suggestions-and-validation.component.tsx', 118, 41),
  changed('web/src/components/checkout/summary.tsx', 6, 2),
  changed('web/src/components/icons.tsx', 1, 0),
];

/** Two pull requests with files in many folders: 140 with every kind of change, and 141 with hundreds of files. */
export function addManyFiles(ado: ReturnType<typeof createFakeAdo>) {
  const add = (pullRequestId: number, title: string, before: PushedFile[], after: PushedFile[]) => {
    const name = `feature/files-${pullRequestId}`;
    const branch = { name: `refs/heads/${name}`, objectId: ado.fixture.base };
    ado.state.branches.set(`${REPO} ${branch.name}`, branch);
    ado.commit(name, before);
    const base = branch.objectId;
    ado.commit(name, after);
    ado.addPr(
      {
        pullRequestId,
        title,
        createdBy: ana,
        sourceRefName: branch.name,
        lastMergeTargetCommit: { commitId: base },
      },
      [branch.objectId],
    );
  };
  add(
    140,
    'Move the basket to the server',
    [
      ...CHANGED.map(({ path, deletions }) => ({ path, body: lines(30) + lines(deletions, 'old') })),
      { path: 'server/services/basket-store.ts', body: lines(40, 'kept') },
      { path: 'server/services/legacy.ts', body: lines(18) },
      { path: 'web/src/pages/old-basket.tsx', body: lines(22, 'page') },
    ],
    [
      ...CHANGED.map(({ path, additions }) => ({ path, body: lines(30) + lines(additions, 'fresh') })),
      { path: 'server/services/basket-store.ts', body: null },
      { path: 'server/services/store.ts', body: lines(40, 'kept') },
      { path: 'server/services/legacy.ts', body: null },
      { path: 'web/src/pages/old-basket.tsx', body: null },
      { path: 'web/src/pages/basket.tsx', body: lines(36, 'screen') },
    ],
  );
  ado.addThread(140, ana, 'Is this rounded?', undefined, 'server/services/baskets.ts');
  ado.addThread(
    140,
    ana,
    'Can this fail?',
    undefined,
    'server/services/payments/providers/refunds/refund.ts',
  );
  ado.addThread(140, ana, 'And twice?', undefined, 'server/services/payments/providers/refunds/refund.ts');
  const hundreds = Array.from(
    { length: 400 },
    (_, i) => `packages/${['app', 'core', 'forms', 'tables'][i % 4]}/src/part-${i % 9}/file-${i}.ts`,
  );
  add(
    141,
    'Format every file',
    [],
    hundreds.map((path, i) => ({ path, body: lines((i % 7) + 1) })),
  );
}
