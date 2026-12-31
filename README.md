# ADO Pocket

Review Azure DevOps pull requests, follow pipelines and read your team's board from an app on your phone and computer.
It looks and works like GitHub Desktop.
Download it for the Mac, sign in with Microsoft, and scan a code to have it on your phone too.

**[Download for Mac](https://github.com/suppa-duppa-labs/ado-pocket/releases/latest/download/ADO-Pocket.dmg)** (Apple Silicon, macOS 15 or newer)

![Reviewing a pull request in the Mac app](docs/mac.png)

<p align="center">
  <img src="docs/phone-prs.png" width="24%" alt="Pull requests split into to review, mine and other">
  <img src="docs/phone-diff.png" width="24%" alt="A diff with a comment thread, in dark mode">
  <img src="docs/phone-pipelines.png" width="24%" alt="Deployments, with one that needs approval at the top">
  <img src="docs/phone-run.png" width="24%" alt="A production deployment waiting for approval">
</p>

- Open pull requests in three groups: to review, mine and other.
  Completed and abandoned ones are one list of everybody's, the last one closed first.
- Filters that hide drafts or show only what is approved, failing, discussed, unread, tagged, or written or reviewed by someone, or leave out tags, authors and reviewers, and an order by latest activity.
- A menu on every pull request in a list, with a long press or a right click, to copy or share its link, or to publish a draft.
- ⌘⇧C, or Ctrl+Shift+C on Windows and Linux, copies the link of the open pull request, ticket or run.
- ⌘Z and ⌘⇧Z, or Ctrl+Z and Ctrl+Shift+Z, undo and redo what you did, step by step: moved tickets, viewed files, filters, what you follow, and the title, description, draft state, reviewers, tags and work items of a pull request.
  What somebody else changed since stays as it is.
- Keyboard shortcuts that can be changed, cleared and reset in the settings of the web app and the Mac app.
- After an update, a popup with what is new, which the settings open again.
- One field that finds any pull request of the project by number, title, author, branch, repository or address.
- Diffs with comments, replies, votes and viewed files.
- In a wide window, the conversation beside the changes, on the left or on the right, with the reviewers, tags and work items next to the description.
- The changed files in their folders or as a list, with the lines of each, and without the test files when you want.
- The rest of the repository while you review: open a whole file, or search files and code.
- Suggested changes as a small diff, applied to the branch with one button.
- Full-screen images, one at a time or several next to each other with one zoom for all of them.
- Merge, auto-complete, abandon, revert, cherry-pick, and skip a policy.
  Only what Azure DevOps lets you do is offered.
- Pipelines with their stages, logs and environments, and approve, reject, rerun, cancel or start a run.
- The tests that failed in a run, with their errors, stack traces and pictures.
- Your team's board, with its columns side by side and the empty ones narrow, whole or narrowed to a sprint, people, types or tags, and tickets with their description, pictures, comments and pull requests.
  Drag a ticket to another column, lane or place, or press and hold it on a phone.
  Write, edit and delete comments on a ticket, with mentions and pictures, and drag its edge to read them beside the description.
- The pull requests that are live in one environment and still wait for the next.
- Follow a run until it finishes, or a pull request until it is in production, and be told once.
- Notifications only for what needs you or what you follow, and one switch to turn them off.
- An icon in the Mac menu bar with the number of pull requests waiting for your review, and a menu of those, your own and new ones nobody reviews yet, with a dot on those with news. It follows the filters of the list, and Settings can switch it off.
- Azure DevOps links open in the Mac app instead of the browser, from [other apps](#open-links-in-the-mac-app) and from [web pages](#links-clicked-in-a-browser), with one switch.
- Several projects, organizations and accounts at once, each as a [space](#spaces) of its own.
- On your phone from the Mac app, or from a server of your own.
- Six themes, each light and dark.
- Text in five sizes, to fit more on the screen or to read it more easily.

## Install it

1. Open the [download](https://github.com/suppa-duppa-labs/ado-pocket/releases/latest/download/ADO-Pocket.dmg) and drag ADO Pocket to Applications.
2. Open it.
   It is not notarized by Apple, so the first time macOS refuses.
   Choose Done, then open System Settings, Privacy & Security, scroll down and choose Open Anyway.
3. Sign in and choose a project.

There are two ways to sign in:

- **With Microsoft**, in your browser.
  This needs the [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli-macos), such as from `brew install azure-cli`.
  The app keeps its own sign-in, apart from the one you use in the terminal.
- **With an access token** from Azure DevOps, with full access.
  It is kept in the Keychain.
  With a token that cannot write work items, the board and the comments of a ticket are only to look at.

It also needs Git, and offers to install Apple's when there is none.
The app says so when there is a newer version, and installs it when you choose to.
Closing the window leaves it running for notifications; quit it with ⌘Q.
The arrows in the title bar, ⌘[ and ⌘] go back to what was open before and forward again, as do the side buttons of a mouse.

## Open links in the Mac app

In Settings, turn on Open Azure DevOps links here, and let macOS change the default browser when it asks.
Links to pull requests, commits, pipeline runs and tickets of your spaces then open in ADO Pocket, and every other link opens in the browser you used before.
The switch first sets up the links from other apps, and then leads on to the [extension](#links-clicked-in-a-browser) for links on web pages.

Links from other apps are handled by [Finicky](https://github.com/johnste/finicky), a free app under the MIT license that becomes the default browser and hands each link on.
The switch downloads Finicky 4.2.2 from its own releases, checks that it comes from its developer and was notarized by Apple, and puts it in Applications.
A Finicky 4 that you already have is used as it is, and a Finicky 3 is replaced and goes to the Trash.

The switch adds a rule for the organizations of your spaces to `~/.finicky.js`, or makes that file, and keeps the rule up to date when your spaces change.
Before that it copies the file to `~/.finicky.js.before-ado-pocket`.
A rule of your own that opens Azure DevOps links in ADO Pocket stays as it is, and the switch counts as on.
Turning it off gives you back the browser from before, takes out what it added, removes the extension, and removes Finicky if the switch installed it and you added no rules of your own.
When something goes wrong, or you keep your browser when macOS asks, it puts everything back as it was.
When it can't change the file safely, or the configuration is in another place, it leaves everything as it is and says so.

To do it by hand instead, install Finicky, make it the default browser, and put this in `~/.finicky.js`, with your organization for `acme` and your browser for `Safari`:

```js
const pocket = 'io.github.suppa-duppa-labs.ado-pocket';
const shown =
  /^https:\/\/(dev\.azure\.com\/acme|acme\.visualstudio\.com)\/.*\/(pullrequest\/\d|commit\/[0-9a-f]{40}|_build\/(results|index)\?)/i;
const ticket =
  /^https:\/\/(dev\.azure\.com\/acme|acme\.visualstudio\.com)\/([^?#]*\/)?(_workitems\/edit\/\d+\/?([?#]|$)|_workitems\/?\?([^#]*&)?id=\d|_(boards\/board|backlogs\/backlog|sprints\/(taskboard|backlog))\/[^?#]*\?([^#]*&)?workitem=\d)/i;

export default {
  defaultBrowser: 'Safari',
  handlers: [
    {
      match: (url, { opener }) =>
        (shown.test(url.href) || ticket.test(url.href)) && opener?.bundleId !== pocket,
      browser: pocket,
    },
  ],
};
```

The `opener` part lets Open in Azure DevOps reach the browser.
The app shows a link in the space of its project, and passes links to projects you have not added on to the browser.
Without Finicky, an Azure DevOps address opens in the app when it starts with `ado-pocket://` instead of `https://`.

### Links clicked in a browser

Finicky only gets the links that other apps open.
For links on web pages, the browser that Finicky passes everything else on to gets a small extension.
This works in Chrome, Crest, Arc, Brave, Edge, Opera, Vivaldi and Chromium.
Safari and Firefox only take extensions that Apple or Mozilla signed, so there the switch covers the links from other apps only.

The switch opens the extensions page of that browser, and a small window next to it shows what to do there:

1. Switch on Developer mode.
2. Drag the folder from the window onto the page.
   In Edge and Opera, choose Load unpacked first, drag the folder into the window that opens, and choose Select.

The window closes by itself once the extension works.
Leave Developer mode on, because browsers stop such extensions without it.
Each profile of a browser, and each Space of Crest, has its own extensions: open the next one and press + next to the switch.
After you change the default browser in `~/.finicky.js`, Finish next to the switch adds the extension to the new one, and the one before keeps it.

A click on a link to a pull request, commit, pipeline run or ticket of your spaces then opens in ADO Pocket, and every other link stays in the browser.
Hold ⌘ while clicking to open a link in a new tab of the browser instead.
Links on pages of Azure DevOps itself, addresses you type and links that first go through another site also stay in the browser, and so do links in private windows and on pages that Crest shows with WebKit.

The extension reads no pages and sends nothing anywhere: it compares the address of a clicked link on your Mac and hands it to the app.
The browser lists it with access to all websites, because such a link can be on any page.
It follows your spaces and updates with the app.
Until it works, the switch shows Finish, and when it no longer works Repair, which open the same window again.
Turning the switch off removes the extension from every browser that has it, and from closed browsers and other profiles when they are next opened.
When Finicky stops being the default browser without the switch, the extension stays but leaves every link to the browser, until the switch is on again.
The app keeps the extension in `~/Library/Application Support/ADO Pocket/ADO Pocket extension`, and puts a file named `io.github.suppa_duppa_labs.ado_pocket.json` in the `NativeMessagingHosts` folder of the browser, which lets the extension reach the app.

## Spaces

A space is one project, opened with one account.
Settings has Add space, which offers the accounts already signed in, a new sign-in with Microsoft and an access token, and then the projects that account can open.
Two spaces can share an account, and an organization can appear with two accounts.

With more than one space, the current one is in the bar at the bottom on a phone and in the top bar on a computer.
Tap it to switch, or press the number of a space in the browser and ⌃ with the number in the Mac app.
It counts what waits in your spaces, and notifications come from all of them.

Lists, the board, drafts, follows, unread marks and the copies of repositories belong to their space.
Appearance, text size and reading preferences are shared.
When a sign-in expires, only the spaces of that account ask for it again.
Removing a space deletes what the app kept for it and changes nothing in Azure DevOps.
Its account is signed out when no other space uses it.

The Mac app shows either its own spaces or those of the server it is connected to.

## Put it on your phone

<p align="center"><img src="docs/mac-phone.png" width="60%" alt="The code to scan with the phone"></p>

Open Phone in the top bar, choose how to connect, and scan the code with the phone's camera.
The page that opens shows how to add it to the Home Screen.

|                    | Wi-Fi                      | Tailscale                                     |
| ------------------ | -------------------------- | --------------------------------------------- |
| Works              | On the same network        | Anywhere                                      |
| Encrypted          | No, so not on a public one | Yes                                           |
| Notifications      | No                         | Yes, from the icon on the Home Screen         |
| Needs on the phone | Nothing                    | [Tailscale](https://tailscale.com), signed in |

The Mac has to be on, awake and running ADO Pocket.
A phone does everything as you, so only connect your own.
Phone lists the ones that are connected and disconnects them, and signing out disconnects them all.

## Run it on a server

On a server it works without a Mac, and on any computer with a browser.
Each device signs in with a passkey, such as Face ID or Touch ID.

You need [Bun](https://bun.com) 1.4 or newer, Git, the [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli), and an organization on `dev.azure.com`.

```sh
git clone https://github.com/suppa-duppa-labs/ado-pocket
cd ado-pocket
bun install
bun run build
cp .env.example .env
```

Put your organization and project in `.env`, then:

```sh
az login --allow-no-subscriptions
bun run start
```

In a second terminal, print the link that adds your first passkey, and open it:

```sh
bun run setup-link
```

One install is for one person.
Everything done in the app is done as the accounts signed in to it, so only give a passkey to yourself.

A phone needs an HTTPS address.
[Tailscale](https://tailscale.com) gives you one that only your own devices can open:

```sh
tailscale serve --bg --https=8960 http://localhost:8960
```

Set `ORIGIN` in `.env` to that address, such as `https://my-server.my-tailnet.ts.net:8960`, and restart the app.
Passkeys belong to the address they were made on, so choose it before adding yours.
Then open it in Safari and use Share, Add to Home Screen.
The Mac app connects to it with Connect to a server.

To keep it running on Linux, adjust the paths in [`deploy/ado-pocket.service`](deploy/ado-pocket.service) and run:

```sh
mkdir -p ~/.config/systemd/user
cp deploy/ado-pocket.service ~/.config/systemd/user/
systemctl --user enable --now ado-pocket
loginctl enable-linger
```

To update, run `git pull && bun install && bun run build` and restart it.

### More projects and accounts

The project in `.env` is the first [space](#spaces) and uses the Azure CLI login of the server.
Add the others in the app, which never changes that login.
Everything they need is in `DATA_DIR`, readable only by the user the app runs as:

| In `DATA_DIR`       | What it holds                                          |
| ------------------- | ------------------------------------------------------ |
| `app.sqlite`        | The first space, your devices and passkeys             |
| `spaces/app.sqlite` | The list of spaces and accounts, and the access tokens |
| `spaces/`           | A folder for each other space                          |
| `accounts/`         | An Azure CLI folder for each Microsoft account you add |

Access tokens are never sent back to a browser.
Each space runs in a process of its own, which needs about 30 MB of memory with a small project and up to 100 MB with a busy one.

A version from before spaces still opens the first space after an update is taken back, with everything in it, and leaves the other spaces alone until you update again.

### Settings

| Name          | What it is                                                      | Default                     |
| ------------- | --------------------------------------------------------------- | --------------------------- |
| `ADO_ORG_URL` | Your organization, such as `https://dev.azure.com/acme`         | Required                    |
| `ADO_PROJECT` | The name of the project                                         | Required                    |
| `ORIGIN`      | The address you open the app on                                 | `http://localhost:8960`     |
| `PORT`        | The port it listens on, on this computer only                   | `8960`                      |
| `DATA_DIR`    | Where it keeps its database and copies of the repositories      | `~/.local/share/ado-pocket` |
| `TRIM_NAMES`  | Text to cut from the start or end of names, separated by commas | Nothing                     |

With `TRIM_NAMES="acme-shop-, - Acme"`, the repository `acme-shop-app` shows as `app` and `Sam Reid - Acme` as `Sam Reid`.

## Good to know

- `Deployments` lists the pipelines that have deployed to an environment, so a new one appears by itself.
- Azure DevOps publishes the log of a step when the step finishes, so a running step has no log yet.
- Changes are checked every 20 seconds while the app is open somewhere, and every minute otherwise.

## Develop

| Command              | What it does                               |
| -------------------- | ------------------------------------------ |
| `bun run dev:server` | Runs the server and restarts it on changes |
| `bun run build`      | Builds the client into `dist`              |
| `bun run engine`     | Compiles the server the Mac app carries    |
| `bun run check`      | Lint and types                             |
| `bun run test`       | API tests against a stand-in Azure DevOps  |
| `bun run e2e`        | Browser tests against the same stand-in    |
| `bun run try`        | Runs the app with made-up data to try out  |

Tests never reach the real Azure DevOps: Bun does not load `.env` by itself here, and `test/env.ts` starts the stand-in with a dummy token.
The browser tests need `bun run build` and `bunx playwright install chromium webkit` first.
Set `WEBKIT_PATH` when Playwright's own WebKit cannot start on the machine.

Do not set `apple-mobile-web-app-status-bar-style` to `black-translucent`: iOS then leaves an empty strip below the app ([WebKit 313800](https://webkit.org/b/313800)).

### Try it with made-up data

`bun run try`, after `bun run build`, starts the app with three made-up organizations, two Microsoft accounts and an access token.
It cannot reach Azure DevOps, Microsoft or your Azure CLI login, and refuses to start with the settings of a real server around it.
It prints two addresses: the app, and a page with the code that opens it, the access token, and buttons to expire a sign-in, send a notification to a space and start over.

| Name                           | What it is                                                     |
| ------------------------------ | -------------------------------------------------------------- |
| `TRY_PORT`, `TRY_CONTROL_PORT` | The ports of the app and of the page, 9470 and 9471 if not set |
| `TRY_URL`, `TRY_CONTROL_URL`   | Their HTTPS addresses, to open them from another device        |
| `TRY_DIR`                      | The folder it keeps everything in                              |

### What's new

Both apps tell once what changed since the version someone had, grouped by version with the newest first.
A change that people notice brings its own entry, in the same pull request:

1. `bun scripts/news.ts add ID` starts `news/ID.json`, for example with the ID `faster-search`.
   It fills in the `version` that brings the change: the one after the last release, or a later one that another entry already waits for.
   It also drops the pictures of old entries, so that only the newest twelve pictured ones keep theirs.
2. Fill it in: `title` in a few words, `text` in a sentence or two for people who use the app, and in `apps` whether it is about `web`, `mac` or both.
   Add `"touch": false` when the web app does not have it on a touch device.
3. For a change that is better seen than read, add `"picture": "still"` or `"picture": "moving"`, and `news/ID.ts` with what to show: a page of the made-up project and what happens on it.
   `bun run build` and `bun scripts/news-pictures.ts ID` then make the pictures, light and dark.
   That needs `ffmpeg` with SVT-AV1.

`bun run check` fails when an entry is malformed or a picture is missing, too large or of no entry.
It also fails when an entry has a version that the last two releases contradict, for example because a release went out before the change was merged.
Correct the `version` in the entry then, also when it is out already.
Without the release tags it cannot tell, and `add` stops: `git fetch --tags` gets them.

Each app remembers on the device which entries it told, by their ID, and shows the others.
So a corrected version tells nobody the same thing again, but a renamed file does.
An entry for a change that was out before the entry was written has the version that brought it and `"released": true`.
It is then not news to people who have the app.

### The Mac app

The window lives in `desktop` and is written in [Blood](https://github.com/anomalyco/blood), which is young: `package.blood` names the version it builds with.
What Blood does not cover yet, such as Apple's network stack, is in `desktop/native/mac.m`.
Without a server of its own to connect to, it starts the one it carries: `server/desktop`, compiled by `bun run engine`.
Building needs a Mac with the Command Line Tools and that version of Blood.

| Command in `desktop`                         | What it does                                                     |
| -------------------------------------------- | ---------------------------------------------------------------- |
| `blood pkg fetch`                            | Fetches what it builds on, once                                  |
| `blood check --all-errors`                   | Types                                                            |
| `blood test`                                 | Tests                                                            |
| `scripts/check-guide.sh`                     | Tests the guide for browsers on a Mac, without showing it        |
| `scripts/check-links.sh`                     | Tests the switch for links on a Mac, on made-up apps, unseen     |
| `bun scripts/palettes.ts`                    | Makes `src/palettes.blood` from `shared/themes.ts`               |
| `uv run scripts/icons.py`                    | Makes `assets/icons.ttf` and `src/icons.blood` from the Octicons |
| `blood build pocket.stage.main -o out/stage` | Builds the app without a window, to run from a script            |
| `scripts/package.sh 1.2.3`                   | Builds the app, the disk image and the archive for a release     |
| `scripts/try-app.sh URL`                     | Builds `out/ADO Pocket Try.app` for the address of `bun run try` |

The app from `scripts/try-app.sh` stands beside the released one, with its own settings, Keychain entries and orange icon.
It opens no `ado-pocket://` links and never updates.

To release, make a signing key once with `scripts/signing-key.sh KEY.p12 PASSWORD-FILE` and keep it safe: an installed app only accepts updates signed with the same key.
Then run `bun run engine`, set `SIGNING_KEY` and `SIGNING_PASSWORD_FILE`, run `scripts/package.sh` with the new version, and attach the disk image and the archive to a GitHub release tagged with that version.
`bun scripts/news.ts notes` prints what is new since the last release, from the entries that came after its tag, for the text of the GitHub release.

## License

[MIT](LICENSE).
Not affiliated with Microsoft or GitHub.
