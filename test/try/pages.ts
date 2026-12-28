export type Person = { id: string; name: string; email: string };
export type Space = { id: string; name: string; organization: string; waiting: number };

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escaped = (text: string) => text.replace(/[&<>"']/g, (c) => ENTITIES[c] as string);

const STYLE = `
:root { color-scheme: light dark; --line: #8886; }
* { box-sizing: border-box; }
body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 30rem; padding: 1rem;
  overflow-wrap: anywhere; }
h1 { font-size: 1.25rem; margin: 0 0 1rem; }
h2 { font-size: 1rem; margin: 1.5rem 0 0.5rem; }
ul { list-style: none; margin: 0; padding: 0; }
li { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.5rem 0;
  border-top: 1px solid var(--line); }
li form { flex: none; }
small { display: block; opacity: 0.7; font-size: 1rem; }
input, button, .button { font: inherit; min-height: 44px; padding: 0 1rem; border-radius: 8px;
  border: 1px solid var(--line); }
input[type=text] { display: block; width: 100%; margin: 0.25rem 0 1rem; }
label.choice { display: flex; align-items: center; gap: 0.75rem; min-height: 44px; padding: 0.25rem 0; }
input[type=radio] { flex: none; width: 1.25rem; height: 1.25rem; min-height: 0; margin: 0; }
button, .button { background: ButtonFace; color: ButtonText; cursor: pointer; }
.button { display: flex; align-items: center; justify-content: center; text-decoration: none; }
.wide { width: 100%; margin-top: 1rem; }
.code { font: 600 2rem ui-monospace, monospace; letter-spacing: 0.1em; text-align: center; margin: 0 0 0.75rem;
  user-select: all; }
[role=alert] { color: light-dark(#b3261e, #ff8a80); }
`;

const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${escaped(title)}</h1>
${body}
</body>
</html>`;

const button = (action: string, field: string, value: string, label: string) =>
  `<form method="post" action="${action}"><input type="hidden" name="${field}" value="${escaped(value)}">` +
  `<button>${label}</button></form>`;

const row = (name: string, under: string, action: string) =>
  `<li><span>${escaped(name)}<small>${escaped(under)}</small></span>${action}</li>`;

const section = (title: string, rows: string[]) =>
  rows.length > 0 ? `<h2>${title}</h2>\n<ul>${rows.join('')}</ul>` : '';

export type AccessToken = { organization: string; token: string; isUsed: boolean };
type Control = { code: string; app: string; spaces: Space[]; people: Person[]; tokens: AccessToken[] };

export function controlPage({ code, app, spaces, people, tokens }: Control): string {
  return page(
    'Try ADO Pocket',
    [
      `<p class="code">${escaped(code)}</p>`,
      `<a class="button" href="${escaped(app)}" target="_blank" rel="noreferrer">Open the app</a>`,
      section(
        'Spaces',
        spaces.map((s) =>
          row(
            s.name,
            s.waiting > 0 ? `${s.organization} - ${s.waiting} waiting` : s.organization,
            button('/notify', 'space', s.id, 'Notify'),
          ),
        ),
      ),
      section(
        'Sign-ins',
        people.map((p) => row(p.name, p.email, button('/expire', 'person', p.id, 'Expire'))),
      ),
      section(
        'Access tokens',
        tokens.map((t) =>
          row(t.token, t.organization, t.isUsed ? button('/expire', 'token', t.organization, 'Expire') : ''),
        ),
      ),
      '<form method="post" action="/reset"><button class="wide">Start over</button></form>',
    ].join('\n'),
  );
}

type Device = { people: Person[]; code?: string; person?: string; wrong?: boolean };

export function devicePage({ people, code = '', person, wrong }: Device): string {
  const choice = (value: string, label: string) =>
    `<label class="choice"><input type="radio" name="person" value="${escaped(value)}" required` +
    `${value === person ? ' checked' : ''}><span>${label}</span></label>`;
  return page(
    'Made-up Microsoft',
    [
      wrong ? '<p role="alert">That code is wrong or has been used.</p>' : '',
      '<form method="post" action="/device">',
      `<label>Code<input type="text" name="code" value="${escaped(code)}" required autocomplete="off"` +
        ' autocapitalize="characters" spellcheck="false"></label>',
      ...people.map((p) => choice(p.id, `${escaped(p.name)}<small>${escaped(p.email)}</small>`)),
      choice('', 'Refuse'),
      '<button class="wide">Continue</button>',
      '</form>',
    ].join('\n'),
  );
}

export const donePage = () => page('Made-up Microsoft', '<p>Done</p>');
