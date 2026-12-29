import { inOrganization } from '../../shared/address';

/** The number of the pull request a web address opens, or null when it is not one of the organization at `base`. */
export function prInAddress(address: string, base: string): number | null {
  const url = URL.canParse(address) ? inOrganization(address, base) : null;
  const [, id] = /\/_git\/.+\/pullrequest\/(\d{1,9})(?:\/|$)/i.exec(url?.pathname ?? '') ?? [];
  return id ? Number(id) : null;
}
