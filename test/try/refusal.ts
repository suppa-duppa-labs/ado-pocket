const REAL = [
  ...['ADO_ORG_URL', 'ADO_PAT', 'ADO_TOKEN', 'AZURE_DEVOPS_EXT_PAT', 'AZURE_DEVOPS_URL'],
  ...['AZURE_PROFILES_URL', 'AZURE_CONFIG_DIR', 'DATA_DIR'],
];
const LIVE_PORT = 8960;

/** Why this environment could lead to something real, naming the setting and never its value. */
export function refusal(env: NodeJS.ProcessEnv): string | null {
  const set = REAL.find((name) => env[name] !== undefined);
  if (set) return `Unset ${set}: the try environment only runs on made-up data.`;
  const live = ['TRY_PORT', 'TRY_CONTROL_PORT'].find((name) => Number(env[name]) === LIVE_PORT);
  return live ? `${live} must not be the port of the live server.` : null;
}
