import { inOrganization } from '../../shared/address';

/** The number of the pull request a web address opens, or null when it is not one of the organization at `base`. */
export function prInAddress(address: string, base: string): number | null {
  const url = URL.canParse(address) ? inOrganization(address, base) : null;
  const [, id] = /\/_git\/.+\/pullrequest\/(\d{1,9})(?:\/|$)/i.exec(url?.pathname ?? '') ?? [];
  return id ? Number(id) : null;
}

/** The number of the work item a web address opens, on its own page or over a board, a backlog or a sprint. */
export function workItemInAddress(address: string, base: string): number | null {
  const url = URL.canParse(address) ? inOrganization(address, base) : null;
  if (!url) return null;
  const { pathname: path, searchParams: query } = url;
  const [, edited] = /\/_workitems\/edit\/(\d+)\/?$/i.exec(path) ?? [];
  const id =
    edited ||
    (/\/_workitems\/?$/i.test(path) && query.get('id')) ||
    (/\/_(boards|backlogs|sprints)\//i.test(path) && query.get('workitem'));
  return id && /^\d{1,9}$/.test(id) ? Number(id) : null;
}
