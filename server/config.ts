import { homedir } from 'node:os';
import { join } from 'node:path';

const env = process.env;

function required(name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Set ${name} in .env`);
  return value;
}

export const config = {
  port: Number(env.PORT || 8960),
  origin: env.ORIGIN || 'http://localhost:8960',
  dataDir: env.DATA_DIR || join(homedir(), '.local/share/ado-pocket'),
  adoBase: required('ADO_ORG_URL').replace(/\/+$/, ''),
  adoProject: encodeURIComponent(required('ADO_PROJECT')),
  trimNames: (env.TRIM_NAMES ?? '').split(',').filter(Boolean),
  adoToken: env.ADO_TOKEN || null,
  adoPat: env.ADO_PAT || null,
  tenant: env.AZURE_TENANT || null,
  gitBase: env.GIT_BASE || null,
  watch: env.WATCH !== 'off',
};
