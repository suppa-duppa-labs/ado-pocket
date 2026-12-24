# ADO Pocket

A Mac app that also serves a phone, and an installable web app for a server, for reviewing and completing the pull requests of an Azure DevOps project and following its pipelines.

## User

One developer who opens pull requests, reviews those of others, and looks after the repositories.
Reviews happen on a computer at a desk and on a phone everywhere else.

## Purpose

- Show what needs a review, what is mine, and everything else, as three separate groups.
- Read diffs quickly, comment on lines, vote, and complete pull requests, including past an unmet policy where permitted.
- Open screenshots full screen with natural zooming, and compare several next to each other.
- Follow deployments: what runs in each environment, what is in progress, why a run failed, and approve, rerun, cancel or start runs.

## Look

GitHub Desktop, in light and dark.
Mode: Operate.
The phone layout follows iOS conventions: a navigation stack, bottom sheets, 44pt targets, native scrolling and paging.

## Constraints

- No taglines, helper text or secondary labels.
- The Mac app works after signing in with Microsoft: no server, passkey or terminal.
- Every action runs as the signed-in Azure DevOps user, so another device only gets in with a passkey or a code from the Mac app.
