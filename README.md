# ADO Pocket

Review Azure DevOps pull requests and follow pipelines from an app on your phone and computer.
It looks and works like GitHub Desktop, and runs on a computer of your own.
There is a native app for the Mac, and the web version installs from the browser on a phone or any computer.

![Reviewing a pull request in the Mac app](docs/mac.png)

<p align="center">
  <img src="docs/phone-prs.png" width="24%" alt="Pull requests split into to review, mine and other">
  <img src="docs/phone-diff.png" width="24%" alt="A diff with a comment thread, in dark mode">
  <img src="docs/phone-pipelines.png" width="24%" alt="Deployments, with one that needs approval at the top">
  <img src="docs/phone-run.png" width="24%" alt="A production deployment waiting for approval">
</p>

- Pull requests in three groups: to review, mine and other.
- Diffs with comments, replies, votes and viewed files.
- Full-screen images, one at a time or several next to each other with one zoom for all of them.
- Merge, auto-complete, abandon, revert, cherry-pick, and skip a policy.
  Only what Azure DevOps lets you do is offered.
- Pipelines with their stages, logs and environments, and approve, reject, rerun, cancel or start a run.
- Notifications only for what needs you, and one switch to turn them off.
- Passkey sign-in, with Face ID or Touch ID.
- Six themes, each light and dark.

## What you need

- [Bun](https://bun.com) 1.4 or newer, and Git.
- The [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli), signed in with the account you use in Azure DevOps.
- An organization on `dev.azure.com`.

## Set it up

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

One install is for one person and one project.
Everything done in the app is done as the account signed in to the Azure CLI, so only give a passkey to yourself.

## Use it on your phone

A phone needs an HTTPS address.
[Tailscale](https://tailscale.com) gives you one that only your own devices can open:

```sh
tailscale serve --bg --https=8960 http://localhost:8960
```

Set `ORIGIN` in `.env` to that address, such as `https://my-server.my-tailnet.ts.net:8960`, and restart the app.
Passkeys belong to the address they were made on, so choose it before adding yours.
Then open it in Safari and use Share, Add to Home Screen.
Notifications on an iPhone only work from the icon on the Home Screen.

To keep it running on Linux, adjust the paths in [`deploy/ado-pocket.service`](deploy/ado-pocket.service) and run:

```sh
mkdir -p ~/.config/systemd/user
cp deploy/ado-pocket.service ~/.config/systemd/user/
systemctl --user enable --now ado-pocket
loginctl enable-linger
```

To update, run `git pull && bun install && bun run build` and restart it.

## Use the Mac app

It needs an Apple Silicon Mac with macOS 15 or newer, and connects to the server you set up above.

1. Download `ADO-Pocket-VERSION-mac.zip` from [Releases](https://github.com/suppa-duppa-labs/ado-pocket/releases), unzip it and move `ADO Pocket` to Applications.
2. Open it.
   It is not notarized by Apple, so the first time macOS refuses: choose Open Anyway in System Settings, Privacy & Security.
3. Enter the address of your server and sign in with the browser, using your passkey.

It says so when there is a newer version, and installs it when you choose to.
Closing the window leaves it running for notifications; quit it with ⌘Q.

## Settings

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
- When the Azure sign-in expires, the app shows a code to sign in again.

## Develop

| Command              | What it does                               |
| -------------------- | ------------------------------------------ |
| `bun run dev:server` | Runs the server and restarts it on changes |
| `bun run build`      | Builds the client into `dist`              |
| `bun run check`      | Lint and types                             |
| `bun run test`       | API tests against a stand-in Azure DevOps  |
| `bun run e2e`        | Browser tests against the same stand-in    |

Tests never reach the real Azure DevOps: Bun does not load `.env` by itself here, and `test/env.ts` starts the stand-in with a dummy token.
The browser tests need `bun run build` and `bunx playwright install chromium webkit` first.
Set `WEBKIT_PATH` when Playwright's own WebKit cannot start on the machine.

Do not set `apple-mobile-web-app-status-bar-style` to `black-translucent`: iOS then leaves an empty strip below the app ([WebKit 313800](https://webkit.org/b/313800)).

### The Mac app

It lives in `desktop` and is written in [Blood](https://github.com/anomalyco/blood), which is young: `package.blood` names the version it builds with.
What Blood does not cover yet, such as Apple's network stack, is in `desktop/native/mac.m`.
Building needs a Mac with the Command Line Tools and that version of Blood.

| Command in `desktop`                         | What it does                                                     |
| -------------------------------------------- | ---------------------------------------------------------------- |
| `blood check --all-errors`                   | Types                                                            |
| `blood test`                                 | Tests                                                            |
| `bun scripts/palettes.ts`                    | Makes `src/palettes.blood` from `shared/themes.ts`               |
| `uv run scripts/icons.py`                    | Makes `assets/icons.ttf` and `src/icons.blood` from the Octicons |
| `blood build pocket.stage.main -o out/stage` | Builds the app without a window, to run from a script            |
| `scripts/package.sh 1.2.3`                   | Builds `ADO Pocket.app` and the archive for a release            |

To release, make a signing key once with `scripts/signing-key.sh KEY.p12 PASSWORD-FILE` and keep it safe: an installed app only accepts updates signed with the same key.
Then set `SIGNING_KEY` and `SIGNING_PASSWORD_FILE`, run `scripts/package.sh` with the new version, and attach the archive to a GitHub release tagged with that version.

## License

[MIT](LICENSE).
Not affiliated with Microsoft or GitHub.
