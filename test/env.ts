import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAdo, PROJECT_NAME } from './fake-ado';

export const root = mkdtempSync(join(tmpdir(), 'ado-pocket-'));
export const ado = createFakeAdo(root);
export const origin = process.env.ORIGIN ?? 'http://localhost:9999';

Object.assign(process.env, {
  ADO_ORG_URL: ado.url,
  ADO_PROJECT: PROJECT_NAME,
  TRIM_NAMES: 'acme-shop-,shop-, - Acme',
  ADO_TOKEN: 'fake',
  GIT_BASE: `file://${root}`,
  DATA_DIR: join(root, 'data'),
  ORIGIN: origin,
});
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
