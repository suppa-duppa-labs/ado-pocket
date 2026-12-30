import type { RawIdentity, RawReviewer, RawThread } from '../server/ado/raw';
import { API_REPO, ana, type createFakeAdo, lee, me } from './fake-ado';

const person = (n: number, displayName: string): RawIdentity => ({
  id: `aaaaaaaa-0000-4000-8000-0000000001${n.toString().padStart(2, '0')}`,
  displayName,
});
const colleagues = [
  'Amara Okafor',
  'Bruno Keller',
  'Chiara Neri',
  'Daan Visser',
  'Elif Demir',
  'Farid Rahimi',
  'Greta Holm',
  'Hugo Marchetti',
  'Ines Carvalho',
  'Jonas Weber',
].map((name, i) => person(i, name));
export const webTeam: RawIdentity = { ...person(50, 'Storefront reviewers'), isContainer: true };

const titles = [
  'Show the delivery date in the basket',
  'Remember the chosen currency',
  'Cache the product pictures for a week',
  'Move the discount rules out of the checkout page',
  'Retry a payment that timed out',
  'Sort the search results by popularity when nothing is typed',
  'Translate the return form into Portuguese',
  'Log out of every device at once',
  'Round the tax per line instead of per order',
  'Drop the old address form',
  'Say why a coupon was refused',
  'Split the order export into files of ten thousand rows',
  'Warn before the session ends',
  'Load the reviews when they scroll into view',
  'Use the new icons in the account menu',
  'Send one mail for orders that ship together',
  'Keep the filters when going back to the list',
  'Count the stock of each warehouse separately',
  'Speed up the first page on slow phones',
  'Let guests follow their order',
];

const inTitle = ['[S2] ', '', '[S1][BUG] ', '[S10] ', ''];
const labels = [
  ['bug', 'checkout'],
  ['accessibility'],
  ['mobile', 'performance'],
  [],
  ['search', 'needs design'],
  ['accounts'],
  ['waiting for the new contract with the delivery company', 'payments'],
];

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

/** What Azure DevOps itself writes among the comments when someone pushes or votes. */
export function notes(
  kind: 'RefUpdate' | 'VoteUpdate' | 'MergeAttempt',
  who: RawIdentity,
  at: string,
): RawThread {
  return {
    id: Date.parse(at) % 1_000_000_000,
    publishedDate: at,
    comments: [
      {
        id: 1,
        parentCommentId: 0,
        author: who,
        content: kind,
        publishedDate: at,
        lastContentUpdatedDate: at,
        commentType: 'system',
      },
    ],
    threadContext: null,
    properties: {
      CodeReviewThreadType: { $value: kind },
      ...(kind === 'VoteUpdate' && {
        CodeReviewVoteResult: { $value: '10' },
        CodeReviewVotedByIdentity: { $value: '1' },
      }),
      ...(kind === 'RefUpdate' && {
        CodeReviewRefNewCommitsCount: { $value: 1 },
        CodeReviewRefUpdatedByIdentity: { $value: '1' },
      }),
    },
    identities: { '1': who },
  };
}

/** Fills the list the way it is for someone with many pull requests, about half of them drafts. */
export function addManyPrs(ado: ReturnType<typeof createFakeAdo>) {
  const asked = (i: number, vote = 0): RawReviewer => ({
    ...(colleagues[i % colleagues.length] ?? ana),
    vote,
  });
  const add = (id: number, title: string, by: RawIdentity, rest: object) =>
    ado.addPr({ pullRequestId: id, title, createdBy: by, ...rest });

  titles.forEach((title, i) => {
    const id = 110 + i;
    const isDraft = i % 2 === 1;
    const isApproved = i % 6 === 0;
    add(id, `${inTitle[i % inTitle.length]}${title}`, me, {
      isDraft,
      creationDate: hoursAgo(20 * (titles.length - i)),
      sourceRefName: 'refs/heads/fix/mine',
      mergeStatus: i % 7 === 3 ? 'conflicts' : 'succeeded',
      reviewers: isDraft
        ? []
        : [asked(i, isApproved ? 10 : 0), asked(i + 3), ...(i % 4 === 0 ? [{ ...webTeam, vote: 0 }] : [])],
      ...(i % 3 === 0 && {
        repository: { id: API_REPO, name: 'acme-shop-api' },
        lastMergeSourceCommit: { commitId: ado.api.test },
        lastMergeTargetCommit: { commitId: ado.api.prod },
      }),
    });
    ado.state.labels.set(id, labels[i % labels.length] ?? []);
    if (isApproved) ado.state.threads.get(id)?.push(notes('VoteUpdate', asked(i), hoursAgo(5 + i)));
    if (i % 5 === 2) ado.addThread(id, ana, 'Could this be shorter?', hoursAgo(2 + i));
  });
  for (const [id, title, by, vote] of [
    [130, 'Check the postcode before the payment', ana, 0],
    [131, 'Show how many items are left', lee, 10],
    [132, 'Open the basket from the header', ana, 0],
  ] as const) {
    add(id, title, by, { creationDate: hoursAgo(150 - id), reviewers: [{ ...me, vote }, asked(id)] });
  }
  for (let id = 20; id < 70; id++) {
    add(
      id,
      `${id % 10 === 4 ? '[S2] ' : ''}Order screen, part ${id - 19}`,
      [me, lee, ana, ana, ana][id % 5] ?? ana,
      {
        status: 'completed',
        creationDate: hoursAgo(1100 - id),
        closedDate: hoursAgo(id === 25 ? 3 : 1000 - id),
        reviewers: [asked(id === 20 ? 1 : 0, 10)],
      },
    );
  }
}
