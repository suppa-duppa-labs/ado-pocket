function parts(url: URL) {
  const [, former] = /^([^.]+)\.visualstudio\.com$/i.exec(url.hostname) ?? [];
  if (!former) return { origin: url.origin, path: url.pathname };
  const path = url.pathname.replace(/^\/DefaultCollection(?=\/|$)/i, '');
  return { origin: 'https://dev.azure.com', path: `/${former}${path}` };
}

/** The same address the way `base` names the organization, or null when it belongs to another one. */
export function inOrganization(address: string, base: string): URL | null {
  const url = new URL(address, base);
  const mine = parts(new URL(base));
  const theirs = parts(url);
  const root = mine.path.replace(/\/+$/, '');
  if (theirs.origin !== mine.origin) return null;
  if (!theirs.path.toLowerCase().startsWith(`${root}/`.toLowerCase())) return null;
  return new URL(`${base}${theirs.path.slice(root.length)}${url.search}`);
}
