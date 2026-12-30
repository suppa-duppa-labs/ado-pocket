import { Hono } from 'hono';
import type { RawIdentity } from '../server/ado/raw';
import type { RawBoard, RawColumn, RawItemComment, RawItemType, RawSprint } from '../server/board/ado';

type Where = { column: string; done?: boolean; lane?: string };
type Text = string | { markdown: string };
type Spec = {
  id: number;
  type: string;
  title: string;
  state: string;
  area?: string;
  sprint?: string;
  to?: RawIdentity;
  tags?: string[];
  on?: Record<string, Where>;
  parent?: number;
  description?: Text;
  criteria?: Text;
  repro?: Text;
  comments?: { by: RawIdentity; text: Text; hoursAgo: number }[];
  changedHoursAgo?: number;
  prs?: number[];
  links?: { rel: string; url: string }[];
  project?: string;
  rev?: number;
  rank?: number | null;
  needs?: { state: string; field: string };
};
type BoardSpec = RawBoard & { team: string; level: string };

export const STOREFRONT = '55555555-5555-4555-8555-000000000001';
export const PAYMENTS = '55555555-5555-4555-8555-000000000002';
export const PLATFORM = '55555555-5555-4555-8555-000000000003';
const LOCKED_PROJECT = '88888888-8888-4888-8888-888888888888';
const NO_LANE = '00000000-0000-0000-0000-000000000000';
const EXPEDITE = '66666666-6666-4666-8666-000000000001';
const ORDER = 'Microsoft.VSTS.Common.StackRank';
const DAY = 24;

const TYPES: RawItemType[] = [
  ['Epic', 'FF7B00', 'icon_crown'],
  ['Feature', '773B93', 'icon_trophy'],
  ['User Story', '009CCC', 'icon_book'],
  ['Bug', 'CC293D', 'icon_insect'],
  ['Task', 'F2CB1D', 'icon_clipboard'],
  ['Investigation', '339947', 'icon_parachute'],
].map(([name = '', color, icon = '']) => ({
  name,
  color,
  icon: { id: icon },
  states: [
    { name: 'New', color: 'b2b2b2', category: 'Proposed' },
    { name: 'Active', color: '007acc', category: 'InProgress' },
    { name: 'Resolved', color: 'ff9d00', category: 'Resolved' },
    { name: 'Closed', color: '339933', category: 'Completed' },
    { name: 'Removed', color: 'ffffff', category: 'Removed' },
  ],
}));
const LEVELS = [
  { id: 'Microsoft.EpicCategory', name: 'Epics', types: ['Epic'] },
  { id: 'Microsoft.FeatureCategory', name: 'Features', types: ['Feature'] },
  { id: 'Microsoft.RequirementCategory', name: 'Stories', types: ['User Story', 'Bug', 'Investigation'] },
];

const ago = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();
const guid = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`;
const areaId = (path: string) => guid(Number(Bun.hash(path) % 1_000_000_000_000n));

type ColumnSpec = [name: string, state: string, split?: 'split'];

function boardOf(n: number, team: string, level: string, columns: ColumnSpec[], lanes: string[]): BoardSpec {
  const types = LEVELS.find((l) => l.name === level)?.types ?? [];
  const extension = `WEF_${guid(n).replaceAll('-', '').toUpperCase()}`;
  const named = (name: string) => ({ referenceName: `${extension}_${name}` });
  return {
    team,
    level,
    id: guid(n),
    name: level,
    columns: columns.map(
      ([name, state, split], i): RawColumn => ({
        id: guid(n * 1000 + i),
        name,
        isSplit: split === 'split',
        columnType: i === 0 ? 'incoming' : i === columns.length - 1 ? 'outgoing' : 'inProgress',
        stateMappings: Object.fromEntries(types.map((t) => [t, state])),
      }),
    ),
    rows: [{ id: NO_LANE, name: null }, ...lanes.map((name) => ({ id: EXPEDITE, name }))],
    fields: {
      columnField: named('Kanban.Column'),
      rowField: named('Kanban.Lane'),
      doneField: named('Kanban.Column.Done'),
    },
  };
}

const simple: ColumnSpec[] = [
  ['New', 'New'],
  ['In progress', 'Active'],
  ['Done', 'Closed'],
];
export const BOARDS = [
  boardOf(
    1,
    STOREFRONT,
    'Stories',
    [
      ['New', 'New'],
      ['Ready', 'New'],
      ['In progress', 'Active', 'split'],
      ['Review', 'Active', 'split'],
      ['Testing', 'Resolved'],
      ['Closed', 'Closed'],
    ],
    ['Expedite'],
  ),
  boardOf(2, STOREFRONT, 'Features', simple, []),
  boardOf(3, STOREFRONT, 'Epics', simple, []),
  boardOf(
    4,
    PAYMENTS,
    'Stories',
    [
      ['Backlog', 'New'],
      ['Doing', 'Active'],
      ['Checking', 'Resolved'],
      ['Released', 'Closed'],
    ],
    [],
  ),
  boardOf(5, PAYMENTS, 'Features', simple, []),
  boardOf(
    6,
    PLATFORM,
    'Stories',
    [
      ['Ideas', 'New'],
      ...['Triage', 'Shaping', 'Sizing', 'Ready'].map((name): ColumnSpec => [name, 'New']),
      ...[
        'Design',
        'Design review',
        'Build',
        'Pair review',
        'Security review',
        'Merge',
        'Deploy to development',
        'Deploy to test',
      ].map((name): ColumnSpec => [name, 'Active']),
      ...[
        'Smoke test',
        'Regression',
        'Acceptance by the business',
        'Waiting for the release window',
        'Deploy to production',
        'Watching',
      ].map((name): ColumnSpec => [name, 'Resolved']),
      ['Done', 'Closed'],
    ],
    [],
  ),
];
const AREAS: Record<string, { name: string; area: string }> = {
  [STOREFRONT]: { name: 'Checkout', area: '' },
  [PAYMENTS]: { name: 'Payments', area: '\\Payments' },
  [PLATFORM]: { name: 'Platform', area: '\\Platform' },
};
const SPRINT_DAYS = 14;
const NOW_IN_SPRINT = 5;
const midnight = (days: number) => `${ago(-days * DAY).slice(0, 10)}T00:00:00Z`;

type SprintSpec = { path: string; from?: number; to?: number };

const SPRINT_NAMES: Record<number, string> = {
  22: "Priya's 100% tidy-up",
  26: 'Getting ready for the busiest weeks of the whole year, with every team',
};
/** Sprint 24 is the one that runs today, and six of them make a release. */
const sprintPath = (n: number) => `Release ${Math.ceil(n / 6)}\\${SPRINT_NAMES[n] ?? `Sprint ${n}`}`;
const sprintSpec = (n: number): SprintSpec => {
  const from = (n - 24) * SPRINT_DAYS - NOW_IN_SPRINT;
  return { path: sprintPath(n), from, to: from + SPRINT_DAYS - 3 };
};
const sprintAt = (hoursAgo: number) =>
  sprintPath(24 - Math.ceil((hoursAgo / DAY - NOW_IN_SPRINT) / SPRINT_DAYS));
const SPRINTS: Record<string, SprintSpec[]> = {
  [STOREFRONT]: [
    { path: 'Someday' },
    ...Array.from({ length: 27 }, (_, i) => sprintSpec(i + 1)),
    { path: 'Release 4', from: sprintSpec(19).from, to: sprintSpec(24).to },
  ],
  [PAYMENTS]: [
    { path: 'Payments 1\\Sprint 1', from: -30, to: -20 },
    { path: 'Payments 1\\Sprint 2', from: -16, to: -2 },
    { path: 'Payments 2\\Sprint 1', from: 2, to: 16 },
  ],
  [PLATFORM]: [],
};
const HIDDEN: Record<string, string[]> = { [STOREFRONT]: ['Microsoft.EpicCategory'] };

/** Reads the part of WIQL that the app writes: comparisons joined by AND and OR, with brackets around them. */
function matcher(where: string, me: RawIdentity, project: string, isIteration: (path: string) => boolean) {
  const tokens = [
    ...where.matchAll(/\[[^\]]+\]|'(?:[^']|'')*'|@\w+(?:\s*-\s*\d+)?|>=|[=<>(),]|-?\d+(?:\.\d+)?|\w+/g),
  ].map(([t]) => t);
  let at = 0;
  const next = () => {
    const token = tokens[at++];
    if (token === undefined) throw new Error('TF51006: The query statement ended too soon.');
    return token;
  };
  const expect = (wanted: string) => {
    if (next() !== wanted) throw new Error(`TF51006: The query statement is missing ${wanted}.`);
  };
  type Test = (fields: Record<string, unknown>) => boolean;
  const value = (): string => {
    const token = next();
    if (token === '@me') return me.id;
    if (token === '@project') return project;
    const [, days] = /^@today\s*-\s*(\d+)$/.exec(token) ?? [];
    if (days) return ago(Number(days) * DAY);
    if (/^-?\d+(\.\d+)?$/.test(token)) return token;
    if (!token.startsWith("'")) throw new Error(`TF51006: ${token} is not a value.`);
    return token.slice(1, -1).replaceAll("''", "'");
  };
  const comparison = (): Test => {
    if (tokens[at] === '(') {
      next();
      const inner = any();
      expect(')');
      return inner;
    }
    const name = next().slice(1, -1);
    const person = (fields: Record<string, unknown>) => fields[name] as RawIdentity | undefined;
    const held = (fields: Record<string, unknown>) => {
      const found = fields[name];
      return typeof found === 'object' && found ? (found as RawIdentity).id : String(found ?? '');
    };
    const operator = next();
    if (operator === 'IN' || operator === 'NOT') {
      if (operator === 'NOT') expect('IN');
      expect('(');
      const all = [value()];
      while (tokens[at] === ',') {
        next();
        all.push(value());
      }
      expect(')');
      return (fields) => all.includes(held(fields)) === (operator === 'IN');
    }
    if (operator === 'CONTAINS') {
      if (!['System.Title', 'System.Tags', 'System.AssignedTo'].includes(name))
        throw new Error(`TF51006: CONTAINS does not work with ${name}.`);
      const part = value().toLowerCase();
      if (name === 'System.Tags' && part.startsWith('@')) throw new Error(`TF51006: ${part} is not a macro.`);
      if (name === 'System.AssignedTo')
        return (fields) => (person(fields)?.displayName ?? '').toLowerCase().includes(part);
      return (fields) => held(fields).toLowerCase().includes(part);
    }
    const isNamed = tokens[at]?.startsWith("'");
    const wanted = value();
    if (name === 'System.AssignedTo' && operator === '=' && isNamed)
      return (fields) => {
        const { displayName = '', uniqueName } = person(fields) ?? {};
        return [displayName, `${displayName} <${uniqueName}>`].includes(wanted);
      };
    if (/^[<>]$/.test(operator)) {
      const compare = (a: string) =>
        Number.isNaN(Number(wanted)) ? a.localeCompare(wanted) : Number(a) - Number(wanted);
      return (fields) =>
        fields[name] !== undefined &&
        (operator === '<' ? compare(held(fields)) < 0 : compare(held(fields)) > 0);
    }
    if (name === 'System.IterationPath' && !isIteration(wanted))
      throw new Error('TF51011: The specified iteration path does not exist.');
    if (operator === '=') return (fields) => held(fields) === wanted;
    if (operator === '>=') return (fields) => held(fields) >= wanted;
    if (operator === 'UNDER')
      return (fields) => held(fields) === wanted || held(fields).startsWith(`${wanted}\\`);
    throw new Error(`TF51006: ${operator} is not an operator.`);
  };
  const all = (): Test => {
    const tests = [comparison()];
    while (tokens[at] === 'AND') {
      next();
      tests.push(comparison());
    }
    return (fields) => tests.every((t) => t(fields));
  };
  const any = (): Test => {
    const tests = [all()];
    while (tokens[at] === 'OR') {
      next();
      tests.push(all());
    }
    return (fields) => tests.some((t) => t(fields));
  };
  const whole = any();
  if (at < tokens.length) throw new Error(`TF51006: The query statement ends with ${tokens[at]}.`);
  return whole;
}

export function createFakeBoards(o: {
  project: { id: string; name: string };
  me: RawIdentity;
  ana: RawIdentity;
  lee: RawIdentity;
  picture: (label: string, color: string) => string;
  linkedPrs: (ticket: number) => string[];
  mayEdit: (areaToken: string) => boolean;
}) {
  const { me, ana, lee, project } = o;
  const priya: RawIdentity = {
    id: 'aaaaaaaa-0000-4000-8000-000000000004',
    displayName: 'Priya Shah - Acme',
    uniqueName: 'priya@acme.example',
  };
  const noah: RawIdentity = {
    id: 'aaaaaaaa-0000-4000-8000-000000000005',
    displayName: 'Noah Lind',
    uniqueName: 'noah@acme.example',
  };
  const tickets = new Map<number, Spec>();
  /** A `reader` has an access token that cannot write tickets. */
  const state = {
    access: 'full' as 'full' | 'refused' | 'off' | 'reader',
    asked: [] as string[],
    queries: [] as string[],
    orderRefused: null as string | null,
    sprints: structuredClone(SPRINTS),
    sprintsFail: false,
    /** Comments are written, but the answer says otherwise. */
    loseAnswers: false,
  };
  const comments = new Map<number, RawItemComment[]>();
  let lastComment = 900_000;
  let base = '';
  const shot = (id: number, name: string) =>
    `${base}/${project.id}/_apis/wit/attachments/${guid(id)}?fileName=${name}`;
  const pictures = new Map<string, string | Uint8Array>([
    [guid(1), o.picture('Basket on a phone', '#8a3ffc')],
    [guid(2), o.picture('Basket with the fix', '#198038')],
    [guid(3), o.picture('Payment page', '#1192e8')],
  ]);

  function everyLink() {
    const own = `${project.id}%2F${guid(9)}%2F`;
    const hidden = `${base}/_apis/wit/workItems/9001`;
    return [
      { rel: 'Hyperlink', url: 'https://example.com/report?done=100%' },
      { rel: 'AttachedFile', url: `${base}/_apis/wit/attachments/${guid(4)}` },
      ...[
        `Git/Commit/${own}4b825dc642cb6eb9a060e54bf8d69288fbee4904`,
        `Git/Ref/${own}GBfeature%2F100%25`,
        `Git/PullRequestId/${LOCKED_PROJECT}%2F${guid(9)}%2F7`,
        `Git/PullRequestId/${own}404`,
        'Git/PullRequestId/100%',
        'Build/Build/9001',
        `Wiki/WikiPage/${own}Discounts%2050%25`,
        'VersionControl/Changeset/12',
      ].map((path) => ({ rel: 'ArtifactLink', url: `vstfs:///${path}` })),
      { rel: 'System.LinkTypes.Related', url: hidden },
      { rel: 'System.LinkTypes.Hierarchy-Forward', url: hidden },
      { rel: 'System.LinkTypes.Remote.Related', url: 'https://dev.azure.com/other/_apis/wit/workItems/12' },
    ];
  }

  const add = (...specs: Spec[]) => {
    for (const s of specs) {
      tickets.set(s.id, s);
      comments.delete(s.id);
    }
  };

  function seed() {
    const mention = (p: RawIdentity) =>
      `<a href="#" data-vss-mention="version:2.0,${p.id}">@${p.displayName}</a>`;
    const story = (id: number, title: string, rest: Partial<Spec> = {}): Spec => ({
      id,
      type: 'User Story',
      title,
      state: 'New',
      ...rest,
    });
    const conversation = (): Spec['comments'] => [
      {
        by: noah,
        hoursAgo: 24 * 40,
        text: [
          '<div>From: Sam Reid<br>Sent: Monday<br>Subject: RE: Saved cards</div><div><br></div>',
          '<div>The bank is fine with it, as long as we never store the full number.</div>',
          '<blockquote><div>Do we need a new contract?</div><blockquote><div>Not before the pilot, but do ask them.</div></blockquote></blockquote>',
          '<p class=MsoNormal><span style="font-size:11.0pt;font-family:Calibri">Kind regards,<br>Noah</span></p>',
        ].join(''),
      },
      {
        by: ana,
        hoursAgo: 24 * 12,
        text: [
          '<div>I went through the flow with two shoppers this morning.</div><div><br></div>',
          '<div>Both of them looked for the saved card <b>above</b> the form, and one of them typed the number again because the saved one looked like an advert.</div><div><br></div>',
          '<div>What I would change:</div>',
          '<ul><li>Put the saved card first</li><li>Show the last four digits and the logo<ul><li>also in dark mode</li></ul></li><li>Say when it expires</li></ul>',
          '<ol><li>Pay</li><li>Confirm at the bank</li><li>Back to the shop</li></ol>',
        ].join(''),
      },
      {
        by: lee,
        hoursAgo: 24 * 9,
        text: {
          markdown: [
            'This is what comes back from the bank when a card has expired:',
            '',
            '```json',
            '{ "status": "declined", "reason": "expired_card", "retry": false, "reference": "b1946ac92492d2347c6235b4d2611184" }',
            '```',
            '',
            'So `retry` has to be read, or we ask three times.',
          ].join('\n'),
        },
      },
      {
        by: priya,
        hoursAgo: 24 * 6,
        text: [
          '<table><tbody><tr><td><b>Card</b></td><td><b>Phone</b></td><td><b>Tablet</b></td><td><b>Computer</b></td><td><b>Notes</b></td></tr>',
          '<tr><td>Credit</td><td>Works</td><td>Works</td><td>Works</td><td>Asks for the code every time</td></tr>',
          '<tr><td>Debit</td><td>Works</td><td>Fails</td><td>Works</td><td>The keyboard covers the button</td></tr></tbody></table>',
        ].join(''),
      },
      {
        by: me,
        hoursAgo: 24 * 5,
        text: `<div>${mention(priya)} thanks, the tablet is <b>fixed</b>. Can you try again?</div>`,
      },
      {
        by: priya,
        hoursAgo: 24 * 4,
        text: `<div><img src="${shot(3, 'payment.svg')}" alt="Payment page"></div>`,
      },
      {
        by: ana,
        hoursAgo: 30,
        text: '<div>The rules are at <a href="https://example.com/payments/handbook/saved-cards/what-we-may-and-may-not-keep?version=2026-11&amp;section=storage-of-card-numbers#expiry">https://example.com/payments/handbook/saved-cards/what-we-may-and-may-not-keep?version=2026-11&amp;section=storage-of-card-numbers#expiry</a></div>',
      },
      { by: me, hoursAgo: 5, text: { markdown: 'Works on my tablet now. Next is **the expiry date**.' } },
      { by: lee, hoursAgo: 1, text: '<div>Nice!</div>' },
    ];
    const [ready, building, review] = ['Ready', 'In progress', 'Review'].map((column) => ({
      doing: { [STOREFRONT]: { column } },
      done: { [STOREFRONT]: { column, done: true } },
    }));
    add(
      { id: 4200, type: 'Epic', title: 'Buying without an account', state: 'Active' },
      {
        id: 4210,
        sprint: 'Release 4',
        type: 'Feature',
        title: 'Guest checkout',
        state: 'Active',
        to: ana,
        parent: 4200,
      },
      {
        id: 4211,
        sprint: sprintPath(24),
        type: 'Feature',
        title: 'A basket that follows you',
        state: 'Active',
        to: me,
        parent: 4200,
      },
      { id: 4212, sprint: 'Release 5', type: 'Feature', title: 'Gift cards', state: 'New', parent: 4200 },
      { id: 4213, sprint: sprintPath(22), type: 'Feature', title: 'Faster search', state: 'Closed', to: lee },
      story(4330, 'Show the delivery date before the address is filled in', {
        sprint: sprintPath(25),
        parent: 4210,
      }),
      story(4331, 'Remember the last used delivery address', {
        sprint: sprintPath(24),
        to: priya,
        parent: 4210,
      }),
      story(4332, 'Let shoppers save a basket for later', { sprint: 'Someday', parent: 4211 }),
      {
        id: 4333,
        sprint: sprintPath(24),
        type: 'Bug',
        title: 'Voucher field accepts spaces',
        state: 'New',
        tags: ['vouchers', 'Phone'],
      },
      story(4334, 'Sort search results by price', { sprint: sprintPath(26), to: lee }),
      story(4335, 'Write down how long an order may stay unpaid', {
        sprint: 'Payments 2\\Sprint 1',
        area: '\\Payments',
      }),
      story(4336, 'Offer a printable packing slip'),
      story(4325, 'Ask for the phone number only when the carrier needs it', {
        sprint: sprintPath(24),
        on: ready?.doing,
        to: me,
        parent: 4210,
      }),
      story(4326, 'Explain why a voucher was refused', {
        sprint: sprintPath(24),
        on: ready?.doing,
        tags: ['Vouchers'],
      }),
      {
        id: 4327,
        sprint: sprintPath(25),
        type: 'Investigation',
        title: 'Find out why the search index grows every night',
        state: 'New',
        on: ready?.doing,
        to: noah,
      },
      {
        id: 4321,
        sprint: sprintPath(24),
        type: 'User Story',
        title: 'Keep the basket when a shopper signs in halfway through the checkout',
        state: 'Active',
        on: building?.doing,
        to: me,
        parent: 4211,
        tags: ['phone', 'Release 4'],
        changedHoursAgo: 2,
        description: [
          '<div>Shoppers often fill a basket first and only sign in at the checkout. Today the basket they had is thrown away and the one from their last visit comes back.</div>',
          '<div><br></div>',
          '<div><b>What we want</b></div>',
          '<ul><li>Both baskets are put together</li><li>Nothing is counted twice, see #4318</li><li>The shopper stays on the page they were on</li></ul>',
          `<div><img src="${shot(1, 'basket.svg')}" alt="Basket on a phone"></div>`,
          '<div>The rules for the prices were agreed in !101.</div>',
        ].join(''),
        criteria: [
          '<table><tbody><tr><td><b>Basket before</b></td><td><b>Saved basket</b></td><td><b>Result</b></td></tr>',
          '<tr><td>2 mugs</td><td>empty</td><td>2 mugs</td></tr>',
          '<tr><td>2 mugs</td><td>1 mug<br>1 plate</td><td>2 mugs<br>1 plate</td></tr></tbody></table>',
          '<ol><li>Signing in never empties the basket</li><li>A sold out item is kept, with a note</li></ol>',
        ].join(''),
        comments: [
          {
            by: ana,
            hoursAgo: 50,
            text: `<div>${mention(me)} does this include the wish list?</div>`,
          },
          {
            by: me,
            hoursAgo: 48,
            text: {
              markdown: `No, only the basket. The wish list is **#4332**.\n\nThanks @<${ana.id.toUpperCase()}>!`,
            },
          },
          {
            by: priya,
            hoursAgo: 3,
            text: `<div>Looks right on my phone now:</div><div><img src="${shot(2, 'fixed.svg')}" alt="Basket with the fix"></div>`,
          },
        ],
      },
      { id: 4340, type: 'Task', title: 'Put two baskets together', state: 'Closed', to: me, parent: 4321 },
      {
        id: 4341,
        type: 'Task',
        title: 'Show a note for sold out items',
        state: 'Active',
        to: me,
        parent: 4321,
      },
      { id: 4342, type: 'Task', title: 'Measure how often it happens', state: 'New', parent: 4321 },
      story(4322, 'Pay with a saved card', {
        sprint: 'Payments 1\\Sprint 2',
        state: 'Active',
        area: '\\Payments',
        on: building?.doing,
        to: ana,
        parent: 4210,
        links: everyLink(),
        comments: conversation(),
        description: {
          markdown: [
            '## Why',
            '',
            'Typing a card number on a phone is the step where most people stop.',
            '',
            '```sql',
            "select step, count(*) from checkouts where device = 'phone' group by step",
            '```',
            '',
            `![Payment page](${shot(3, 'payment.svg')})`,
            '',
            '- [x] Agreed with the bank',
            '- [ ] Agreed with support',
          ].join('\n'),
        },
      }),
      story(4323, 'Show the total with delivery in the basket', {
        sprint: sprintPath(24),
        state: 'Active',
        on: building?.done,
        to: lee,
        tags: ['Release 4'],
        description:
          '<div>The basket shows the price of the items only, so the total at the end is a surprise.</div>',
        comments: [{ by: ana, hoursAgo: 26, text: '<div>Support gets a call about this every day.</div>' }],
      }),
      {
        id: 4318,
        sprint: sprintPath(24),
        type: 'Bug',
        title: 'Items are counted twice after going back from the payment page',
        state: 'Active',
        on: { [STOREFRONT]: { column: 'In progress', lane: 'Expedite' } },
        to: me,
        repro: [
          '<div>1. Put one mug in the basket</div><div>2. Go to the payment page</div><div>3. Press Back</div>',
          '<div><br></div><div><b>Expected:</b> one mug</div><div><b>Actual:</b> two mugs</div>',
        ].join(''),
      },
      story(
        4319,
        'Make the address form usable with a screen reader, including the list of suggested addresses, the note about deliveries to islands and every message that appears while the shopper is still typing',
        { sprint: sprintPath(24), state: 'Active', on: review?.doing, to: priya, tags: ['Accessibility'] },
      ),
      {
        id: 4317,
        sprint: sprintPath(22),
        type: 'Bug',
        title: 'Prices show three decimals in the order email',
        state: 'Active',
        on: review?.done,
        to: noah,
        needs: { state: 'Resolved', field: 'Resolved Reason' },
      },
      story(4315, 'Tell the warehouse when an order is cancelled', {
        sprint: sprintPath(24),
        state: 'Resolved',
        to: lee,
      }),
      {
        id: 4314,
        sprint: 'Payments 1\\Sprint 2',
        type: 'Bug',
        title: 'Refunds are listed under the wrong day',
        state: 'Resolved',
        area: '\\Payments',
        to: me,
      },
      story(4350, 'Move the nightly jobs to the new scheduler', {
        area: '\\Platform',
        state: 'Active',
        on: { [PLATFORM]: { column: 'Build' }, [STOREFRONT]: { column: 'In progress' } },
        to: noah,
      }),
      story(4351, 'Rotate the keys of the payment provider without a pause', {
        area: '\\Platform',
        state: 'Resolved',
        on: { [PLATFORM]: { column: 'Waiting for the release window' } },
        to: me,
      }),
      story(4352, 'Keep the logs of a run for a year', {
        area: '\\Platform',
        on: { [PLATFORM]: { column: 'Ready' } },
      }),
    );
    const parts = ['basket', 'search page', 'order email', 'address form', 'product page', 'returns page'];
    const work = ['Tidy up the', 'Speed up the', 'Correct the prices on the', 'Translate the', 'Test the'];
    const owners = [ana, lee, priya, noah, me];
    for (let i = 0; i < 140; i++) {
      add({
        id: 4100 - i,
        type: i % 4 === 0 ? 'Bug' : 'User Story',
        title: `${work[i % work.length]} ${parts[i % parts.length]}`,
        state: 'Closed',
        to: i === 120 ? me : owners[i % 4],
        changedHoursAgo: 20 + i * 14,
        sprint: sprintAt(20 + i * 14),
      });
    }
    add({
      id: 3000,
      type: 'User Story',
      title: 'Open the shop',
      state: 'Closed',
      to: me,
      sprint: sprintPath(1),
      changedHoursAgo: 800 * DAY,
    });
  }

  const iterationOf = (path?: string) => (path ? `${project.name}\\${path}` : project.name);
  const isIteration = (path: string) =>
    [...Object.values(state.sprints).flat(), ...tickets.values()].some(
      (s) => iterationOf('path' in s ? s.path : s.sprint) === path,
    );
  const areaOf = (s: Spec) => `${project.name}${s.area ?? ''}`;
  const uppers = (path: string) => path.split('\\').map((_, i, all) => all.slice(0, i + 1).join('\\'));
  const areas = () => {
    const used = [...Object.values(AREAS), ...tickets.values()].map(({ area = '' }) => project.name + area);
    return [...new Set(used.flatMap(uppers))];
  };
  const areaToken = (path: string) =>
    uppers(path)
      .map((upper) => `vstfs:///Classification/Node/${areaId(upper)}`)
      .join(':');
  function areaTree(path: string, depth: number): object {
    const inside = areas().filter((area) => uppers(area).at(-2) === path);
    return {
      identifier: areaId(path),
      name: path.split('\\').at(-1),
      structureType: 'area',
      hasChildren: inside.length > 0,
      ...(depth > 0 && inside.length > 0 && { children: inside.map((area) => areaTree(area, depth - 1)) }),
    };
  }
  const isOn = (s: Spec, board: BoardSpec) => {
    const area = `${project.name}${AREAS[board.team]?.area}`;
    const inArea = areaOf(s) === area || areaOf(s).startsWith(`${area}\\`);
    return inArea && board.columns[0] && s.type in board.columns[0].stateMappings;
  };
  function fieldsOf(s: Spec): Record<string, unknown> {
    const body = (t?: Text) => (typeof t === 'object' ? t.markdown : t);
    const fields: Record<string, unknown> = {
      'System.Id': s.id,
      'System.TeamProject': s.project ?? project.name,
      'System.AreaPath': areaOf(s),
      'System.IterationPath': iterationOf(s.sprint),
      'System.Title': s.title,
      'System.WorkItemType': s.type,
      'System.State': s.state,
      'System.AssignedTo': s.to,
      'System.Tags': s.tags?.length ? s.tags.join('; ') : undefined,
      'System.ChangedDate': ago(s.changedHoursAgo ?? 30),
      'System.Description': body(s.description),
      'Microsoft.VSTS.Common.AcceptanceCriteria': body(s.criteria),
      'Microsoft.VSTS.TCM.ReproSteps': body(s.repro),
      [ORDER]: s.rank === undefined ? s.id : s.rank,
      'System.Parent': s.parent,
    };
    for (const board of BOARDS) {
      if (!isOn(s, board)) continue;
      const where = (board.level === 'Stories' && s.on?.[board.team]) || {
        column: board.columns.find((c) => c.stateMappings[s.type] === s.state)?.name ?? '',
      };
      fields[board.fields.columnField.referenceName] = where.column;
      fields[board.fields.doneField.referenceName] = where.done ?? false;
      if (where.lane) fields[board.fields.rowField.referenceName] = where.lane;
      fields['System.BoardColumn'] = where.column;
    }
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null));
  }
  const knownFields = new Set([
    ...BOARDS.flatMap((b) => Object.values(b.fields).map((f) => f.referenceName)),
    'System.BoardColumn',
  ]);

  const revOf = (s: Spec) => s.rev ?? 3;

  function change(id: number, fields: Partial<Spec>) {
    const found = tickets.get(id);
    if (found) tickets.set(id, { ...found, changedHoursAgo: 0, ...fields, rev: revOf(found) + 1 });
  }

  function written(s: Spec, fields: Map<string, unknown>): Spec | string {
    const next = { ...s, on: { ...s.on } };
    const wanted = fields.get('System.State');
    if (typeof wanted === 'string') {
      if (s.needs?.state === wanted)
        return `TF401320: Rule Error for field ${s.needs.field}. Error code: Required, InvalidEmpty.`;
      next.state = wanted;
      for (const board of BOARDS) {
        const column = board.columns.find((c) => c.name === next.on[board.team]?.column);
        if (board.level === 'Stories' && column?.stateMappings[s.type] !== wanted) delete next.on[board.team];
      }
    }
    const rank = fields.get(ORDER);
    if (typeof rank === 'number') next.rank = rank;
    for (const board of BOARDS) {
      const { columnField, rowField, doneField } = board.fields;
      const [column, lane, done] = [columnField, rowField, doneField].map((f) => fields.get(f.referenceName));
      if (column === undefined && lane === undefined && done === undefined) continue;
      if (!isOn(s, board)) return 'TF51535: The ticket is not on this board.';
      const was = (board.level === 'Stories' && next.on[board.team]) || {
        column: board.columns.find((c) => c.stateMappings[s.type] === next.state)?.name ?? '',
      };
      const where = {
        column: (column as string) ?? was.column,
        lane: ((lane as string) ?? was.lane) || undefined,
        done: (done as boolean) ?? was.done,
      };
      const found = board.columns.find((c) => c.name === where.column);
      if (found?.stateMappings[s.type] !== next.state)
        return 'TF401320: Rule Error for field State. Error code: Required, HasValues, LimitedToValues.';
      if (where.done && !found.isSplit) return 'TF401320: Rule Error for field Column Done.';
      if (where.lane && !board.rows?.some((r) => r.name === where.lane))
        return 'TF401320: Rule Error for field Lane.';
      if (board.level === 'Stories') next.on[board.team] = where;
    }
    return next;
  }

  const api = new Hono();
  api.use(async (c, next) => {
    const { pathname } = new URL(c.req.url);
    if (/_apis\/(work|wit|FeatureManagement)\//.test(pathname))
      state.asked.push(`${c.req.method} ${pathname}`);
    if (state.access === 'refused' && /_apis\/work\//.test(pathname)) return c.text('', 401);
    const writes = c.req.method !== 'GET' && !/\/(wiql|workitemsbatch)$/.test(pathname);
    if (state.access === 'reader' && writes) return c.text('', 401);
    await next();
  });
  api.get('/_apis/projects/:id/teams', (c) =>
    c.json({ value: Object.entries(AREAS).map(([id, { name }]) => ({ id, name })) }),
  );
  api.get('/_apis/FeatureManagement/FeatureStates/host/project/:id/:feature', (c) =>
    c.json({
      featureId: c.req.param('feature'),
      scope: { userScoped: false, settingScope: 'project' },
      state: state.access === 'off' ? 'disabled' : 'enabled',
    }),
  );

  const work = new Hono().basePath(`/${project.name}/:team/_apis/work`);
  const ofTeam = (team: string) => BOARDS.filter((b) => b.team === team);
  work.get('/boards', (c) =>
    c.json({
      value: ofTeam(c.req.param('team')).map(({ id, name }) => ({ id, name, url: `${base}/${id}` })),
    }),
  );
  work.get('/boards/:board', (c) => {
    const { board } = c.req.param();
    const found = ofTeam(c.req.param('team')).find((b) => b.id === board || b.name === board);
    if (!found) return c.json({ message: 'The board does not exist.' }, 404);
    const { team: _team, level: _level, ...raw } = found;
    return c.json({ ...raw, revision: 3, isValid: true });
  });
  work.get('/backlogconfiguration', (c) => {
    const [epics, features, stories] = LEVELS.map(({ id, name }) => ({ id, name }));
    return c.json({
      requirementBacklog: stories,
      portfolioBacklogs: [epics, features],
      hiddenBacklogs: HIDDEN[c.req.param('team')] ?? [],
      backlogFields: { typeFields: { Order: ORDER } },
      bugsBehavior: 'asRequirements',
    });
  });
  work.get('/teamsettings/teamfieldvalues', (c) => {
    const value = `${project.name}${AREAS[c.req.param('team')]?.area}`;
    return c.json({
      field: { referenceName: 'System.AreaPath' },
      defaultValue: value,
      values: [{ value, includeChildren: true }],
    });
  });
  work.get('/teamsettings/iterations', (c) => {
    if (state.sprintsFail) return c.json({ message: 'VS402881: The iterations could not be read.' }, 500);
    const today = midnight(0);
    const all = (state.sprints[c.req.param('team')] ?? []).map(({ path, from, to }): RawSprint => {
      const startDate = from === undefined ? null : midnight(from);
      const finishDate = to === undefined ? null : midnight(to);
      const timeFrame =
        !startDate || !finishDate || startDate > today ? 'future' : finishDate < today ? 'past' : 'current';
      const name = path.split('\\').at(-1) ?? '';
      const at = Object.values(SPRINTS)
        .flat()
        .findIndex((s) => s.path === path);
      return {
        id: guid(700_000 + at),
        name,
        path: iterationOf(path),
        attributes: { startDate, finishDate, timeFrame },
      };
    });
    return c.json({ count: all.length, value: all });
  });

  work.patch('/workitemsorder', async (c) => {
    if (state.orderRefused) return c.json({ message: state.orderRefused }, 400);
    const { ids, parentId, previousId, nextId } = await c.req.json<
      Record<string, number> & { ids: number[] }
    >();
    const board = BOARDS.find((b) => b.team === c.req.param('team') && b.level === 'Stories');
    const moved = tickets.get(ids[0] ?? 0);
    if (!board || !moved || ids.length !== 1) return c.json({ message: 'No work item IDs are listed.' }, 400);
    if ((moved.parent ?? 0) !== parentId)
      return c.json({ message: `Work item ${moved.id} has another parent.` }, 400);
    const rankOf = (s: Spec) => (s.rank === undefined ? s.id : s.rank) ?? Number.POSITIVE_INFINITY;
    const all = [...tickets.values()].filter((s) => s !== moved && isOn(s, board));
    all.sort((a, b) => (rankOf(a) === rankOf(b) ? a.id - b.id : rankOf(a) - rankOf(b)));
    const at = (id: number | undefined) => all.findIndex((s) => s.id === id);
    if ((previousId && at(previousId) < 0) || (nextId && at(nextId) < 0))
      return c.json({ message: 'TF401232: A work item does not exist.' }, 404);
    all.splice(previousId ? at(previousId) + 1 : nextId ? at(nextId) : 0, 0, moved);
    const last = all.indexOf(moved);
    for (const [i, s] of all.entries()) if (i <= last || Number.isFinite(rankOf(s))) s.rank = (i + 1) * 1000;
    moved.rev = revOf(moved) + 1;
    return c.json({ count: 1, value: [{ id: moved.id, order: moved.rank }] });
  });
  api.route('/', work);

  api.post(`/${project.name}/_apis/wit/wiql`, async (c) => {
    const { query } = await c.req.json<{ query: string }>();
    state.queries.push(query);
    if (query.length > 32_000) return c.json({ message: 'TF51006: The query statement is too long.' }, 400);
    const [, where = '', by = '', direction] =
      /^SELECT \[System\.Id\] FROM WorkItems WHERE (.+) ORDER BY \[([^\]]+)\] (ASC|DESC)$/.exec(query) ?? [];
    try {
      const test = matcher(where, me, project.name, isIteration);
      const found = [...tickets.values()].map(fieldsOf).filter(test);
      const compare = (a: Record<string, unknown>, b: Record<string, unknown>) =>
        String(a[by] ?? '').localeCompare(String(b[by] ?? ''), 'en', { numeric: true });
      found.sort((a, b) => (direction === 'DESC' ? compare(b, a) : compare(a, b)));
      const top = Math.min(20_000, Number(c.req.query('$top') ?? 20_000));
      return c.json({
        queryType: 'flat',
        workItems: found.slice(0, top).map((f) => ({ id: f['System.Id'], url: `${base}/${f['System.Id']}` })),
      });
    } catch (e) {
      return c.json({ message: (e as Error).message }, 400);
    }
  });
  api.post('/_apis/wit/workitemsbatch', async (c) => {
    const { ids, fields, errorPolicy } = await c.req.json<{
      ids: number[];
      fields: string[];
      errorPolicy?: string;
    }>();
    if (ids.length > 200) return c.json({ message: 'VS403474: Too many work items were asked for.' }, 400);
    const unknown = fields.find((f) => /^WEF_|BoardColumn/.test(f) && !knownFields.has(f));
    if (unknown) return c.json({ message: `TF51535: Cannot find field ${unknown}.` }, 400);
    if (errorPolicy !== 'omit' && ids.some((id) => !tickets.has(id)))
      return c.json({ message: 'TF401232: A work item does not exist.' }, 404);
    return c.json({
      count: ids.length,
      value: ids.map((id) => {
        const found = tickets.get(id);
        if (!found) return null;
        const all = fieldsOf(found);
        return {
          id,
          rev: revOf(found),
          fields: Object.fromEntries(fields.flatMap((f) => (f in all ? [[f, all[f]]] : []))),
        };
      }),
    });
  });
  api.patch(`/${project.name}/_apis/wit/workitems/:id`, async (c, next) => {
    type Op = { op: string; path: string; value?: unknown };
    const ops = await c.req.raw.clone().json();
    if (!Array.isArray(ops) || !ops.every((o: Op) => /^\/(rev$|fields\/)/.test(o.path))) return next();
    if (c.req.header('content-type') !== 'application/json-patch+json')
      return c.json({ message: 'The request indicated a Content-Type that is not supported.' }, 415);
    const id = Number(c.req.param('id'));
    const found = tickets.get(id);
    if (!found) return c.json({ message: `TF401232: Work item ${id} does not exist.` }, 404);
    const fields = new Map<string, unknown>();
    for (const { op, path, value } of ops as Op[]) {
      if (op === 'test' && value !== revOf(found))
        return c.json({ message: 'VS403351: Test Operation for path /rev failed.' }, 412);
      if (op === 'add') fields.set(path.slice('/fields/'.length), value);
    }
    for (const name of fields.keys())
      if (!['System.State', ORDER].includes(name) && !/^WEF_/.test(name))
        return c.json({ message: `TF401326: Invalid field status 'ReadOnly' for field '${name}'.` }, 400);
    if (!o.mayEdit(areaToken(areaOf(found))))
      return c.json(
        {
          message:
            'TF237111: The current user does not have permissions to save work items under the specified area path.',
        },
        403,
      );
    const changed = written(found, fields);
    if (typeof changed === 'string') return c.json({ message: changed }, 400);
    if (c.req.query('validateOnly') !== 'true' && fields.size > 0) change(id, changed);
    const now = tickets.get(id) ?? found;
    return c.json({ id, rev: revOf(now), fields: fieldsOf(now) });
  });
  api.get(`/${project.name}/_apis/wit/classificationnodes/areas`, (c) =>
    c.json(areaTree(project.name, Number(c.req.query('$depth') ?? 0))),
  );
  api.get(`/${project.name}/_apis/wit/workitemtypes`, (c) => c.json({ count: TYPES.length, value: TYPES }));
  api.get(`/${LOCKED_PROJECT}/*`, (c) => c.text('', 401));
  api.get('/_apis/wit/workitems/:id', (c) => {
    const id = Number(c.req.param('id'));
    const found = tickets.get(id);
    if (!found) return c.json({ message: `TF401232: Work item ${id} does not exist.` }, 404);
    const link = (rel: string, other: number) => ({ rel, url: `${base}/_apis/wit/workItems/${other}` });
    const formats = [
      ['System.Description', found.description],
      ['Microsoft.VSTS.Common.AcceptanceCriteria', found.criteria],
      ['Microsoft.VSTS.TCM.ReproSteps', found.repro],
    ] as const;
    return c.json({
      id,
      rev: revOf(found),
      fields: fieldsOf(found),
      multilineFieldsFormat: Object.fromEntries(
        formats.flatMap(([name, text]) =>
          text ? [[name, typeof text === 'object' ? 'markdown' : 'html']] : [],
        ),
      ),
      relations: [
        ...(found.parent ? [link('System.LinkTypes.Hierarchy-Reverse', found.parent)] : []),
        ...[...tickets.values()]
          .filter((t) => t.parent === id)
          .map((t) => link('System.LinkTypes.Hierarchy-Forward', t.id)),
        ...o.linkedPrs(id).map((url) => ({ rel: 'ArtifactLink', url, attributes: { name: 'Pull Request' } })),
        ...(found.links ?? []),
      ],
    });
  });
  const commentsOf = (id: number): RawItemComment[] => {
    const known = comments.get(id);
    if (known) return known;
    const seeded = (tickets.get(id)?.comments ?? []).map(({ by, text, hoursAgo }, i): RawItemComment => {
      const at = ago(hoursAgo);
      return {
        id: id * 100 + i + 1,
        text: typeof text === 'object' ? text.markdown : text,
        format: typeof text === 'object' ? 'markdown' : 'html',
        createdBy: by,
        createdDate: at,
        modifiedDate: at,
      };
    });
    comments.set(id, seeded);
    return seeded;
  };
  const addComment = (id: number, by: typeof me, text: string, format = 'markdown') => {
    const at = new Date().toISOString();
    const added: RawItemComment = {
      id: ++lastComment,
      text,
      format,
      createdBy: by,
      createdDate: at,
      modifiedDate: at,
    };
    commentsOf(id).push(added);
    change(id, {});
    return added;
  };
  const talk = '/:project/_apis/wit/workItems/:id/comments';
  api.use(`${talk}/*`, async (c, next) => {
    const id = Number(c.req.param('id'));
    const found = tickets.get(id);
    if (!found) return c.json({ message: `TF401232: Work item ${id} does not exist.` }, 404);
    if (c.req.method !== 'GET' && !o.mayEdit(areaToken(areaOf(found))))
      return c.json(
        { message: 'TF237111: The current user does not have permissions to save comments.' },
        403,
      );
    if (['POST', 'PATCH'].includes(c.req.method) && !/^(markdown|html)$/.test(c.req.query('format') ?? ''))
      return c.json({ message: 'The format of the comment is missing.' }, 400);
    await next();
  });
  api.get(talk, (c) => {
    const all = commentsOf(Number(c.req.param('id'))).filter((x) => !x.isDeleted);
    if (c.req.query('order') === 'desc') all.reverse();
    const from = Number(c.req.query('continuationToken') ?? 0);
    const top = Math.min(Number(c.req.query('$top') ?? 2), 2);
    const page = all.slice(from, from + top);
    const rest = from + top < all.length ? { continuationToken: String(from + top) } : {};
    return c.json({ totalCount: all.length, count: page.length, comments: page, ...rest });
  });
  api.post(talk, async (c) => {
    const { text } = await c.req.json<{ text: string }>();
    const added = addComment(Number(c.req.param('id')), me, text, c.req.query('format'));
    if (state.loseAnswers) return c.json({ message: 'The answer got lost.' }, 503);
    return c.json(added);
  });
  api.on(['GET', 'PATCH', 'DELETE'], `${talk}/:comment`, async (c) => {
    const found = commentsOf(Number(c.req.param('id'))).find((x) => x.id === Number(c.req.param('comment')));
    if (!found || found.isDeleted) return c.json({ message: 'The comment does not exist.' }, 404);
    if (c.req.method === 'GET') return c.json(found);
    if (found.createdBy.id !== me.id) return c.json({ message: 'This is not your comment.' }, 403);
    if (c.req.method === 'DELETE') found.isDeleted = true;
    else {
      const { text } = await c.req.json<{ text: string }>();
      Object.assign(found, { text, format: c.req.query('format'), modifiedDate: new Date().toISOString() });
    }
    return c.json(found);
  });
  api.post('/:project/_apis/wit/attachments', async (c) => {
    const id = guid(1000 + pictures.size);
    pictures.set(id, new Uint8Array(await c.req.arrayBuffer()));
    const name = encodeURIComponent(c.req.query('fileName') ?? '');
    return c.json(
      { id, url: `${base}/${c.req.param('project')}/_apis/wit/attachments/${id}?fileName=${name}` },
      201,
    );
  });
  api.get('/:project/_apis/wit/attachments/:id', (c) => {
    const found = pictures.get(c.req.param('id'));
    return found
      ? new Response(found as BodyInit)
      : c.json({ message: 'The attachment does not exist.' }, 404);
  });

  return {
    api,
    state,
    types: TYPES,
    tickets,
    add,
    change,
    revision: (id: number) => revOf(tickets.get(id) as Spec),
    commentsOf,
    addComment,
    start(url: string) {
      base = url;
      seed();
    },
    areaToken,
    isArea: (token: string) => areas().some((area) => areaToken(area) === token),
    summaryOf(id: number) {
      const found = tickets.get(id);
      return {
        'System.Title': found?.title ?? `Story ${id}`,
        'System.WorkItemType': found?.type ?? 'User Story',
        'System.State': found?.state ?? 'Active',
      };
    },
  };
}
