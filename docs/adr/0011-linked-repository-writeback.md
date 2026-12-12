# 0011. Writing to a linked project's own git: commit freely, push only the confirmed current branch

Status: accepted, 12 Dec 2026. The owner approved the git behaviour on 11 Dec 2026 (rulings D-2 in `docs/handoff/incoming/linked-projects-deployment.md`, refined in the spec of 11 Dec, `2026-12-11-claude-linked-projects-deployed.md`, PR #168) and accepted that spec on 12 Dec 2026. The owner approved merging IMP-81 (PR #174, ticket 06) on 12 Dec 2026.

## Context

A linked project is a folder and a git repository that the owner already has. Spekin uses it in place and never copies it (link-in-place, `feat/import-existing-project`). ROADMAP says that repository writeback needs its own ADR and owner approval. The first cut of the links API had two write routes:

- `POST /api/links/{id}/git/commit`, which runs `git add -A` and `git commit -m`
- `POST /api/links/{id}/git/push`, which runs a plain `git push`

A plain `git push` does whatever the folder's config says: `push.default`, `remote.<name>.push` refspecs (which may carry a `+` force), `push.followTags`, and on-demand submodule pushes. It can push branches and tags that the owner never looked at. Commits stay on the owner's computer, but a push leaves it and changes a shared remote. That is the highest-stakes action in this feature.

## Alternatives

1. **Keep the plain `git push` behind a confirm.** This is simple, but the confirm cannot say what will actually go, because the folder's config decides that.
2. **No push at all, commit only.** This is the safest option. But the owner asked for push, and the "last push" fact would then always come from outside Spekin.
3. **Push only the current branch to its own configured upstream, with an explicit refspec, after a confirm that names the branch and the commit count, and re-checked against the folder at push time.** (chosen)

## Decision

- **Commit:** Spekin may commit in a linked folder without asking (D-2). It uses the folder's own git, its own identity and its own history. This is unchanged.
- **Push:** a push goes only when all of these hold. The rule is the core function `spekin_core::plan_push`, and the server only runs what it returns.
  - The folder is a git repository, and HEAD is on a branch (not detached).
  - That branch has a configured upstream on a remote: `branch.<b>.remote` is not `.` and `branch.<b>.merge` is a `refs/heads/...` ref. Spekin never creates a remote branch and never sets an upstream. With no upstream, the push is refused with `no_upstream`.
  - The request carries the branch and the ahead count that the owner confirmed in the prompt (`GitPushRequest`). Both must still equal what `GitStatus` reports at push time. If either changed, the push is refused with `push_confirm_stale`, plus the current branch and count, and the prompt asks again.
  - There is at least one commit to push (`nothing_to_push` otherwise).
- **The command** is exactly `git -c push.followTags=false push --recurse-submodules=no <remote> refs/heads/<branch>:<merge-ref>`. The refspec has no `+`, and the command never uses `--force`, `--force-with-lease`, `--mirror`, `--tags` or `--all`. A remote name that starts with `-` or contains whitespace, or a merge ref that is not `refs/heads/...`, is refused (`unsafe_upstream`). The command is never interactive (`GIT_TERMINAL_PROMPT=0`), and credentials are scrubbed from its output.
- **A rejected push** (non-fast-forward, hook, permissions) is returned as it is (`GitAction.ok = false` with git's output). It is never retried and never forced.
- **"Last push"** (owner, 12 Dec 2026) is the commit time of the newest commit on the upstream (remote-tracking) branch. Spekin records no push time of its own.
- No screen exists yet. The push prompt (ticket 08) waits for its board, and until then only the API enforces this.

## Why

The owner must know exactly what leaves the machine (D-2: "every push needs Enrico's explicit confirm"; spec: "the confirm shows the branch and the number of commits"). An explicit refspec makes the confirm true, whatever the folder's config says. Re-checking at push time closes the gap between the prompt and the push, for example a commit made in a terminal meanwhile. Forbidding force keeps remote history from ever being rewritten.

## Consequences

- The old body-less `POST .../git/push` is gone. A client must send `{ branch, ahead }`, which it takes from `GET .../git`.
- A branch without an upstream cannot be pushed from Spekin. The owner sets the upstream in their own git first.
- `GitStatus.branch` and `.upstream` are now blank when git fails (a detached HEAD, no upstream). Before, they held git's error text.
- Tags are never pushed by Spekin, so releases (ticket 01) reach the remote only by the owner's own `git push --tags` or their tooling.

## Replaces

The plain `git push` of the first links API (`f0ff459`). It does not replace any earlier ADR.
