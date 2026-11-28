---
name: uncontainer
description: Run CI checks in disposable Debian ARM64 guests and reuse a guest per Git worktree for multi-command agent tasks with uncontainer. Use when testing a checkout with uncontainer, exposing a guest service, or inspecting and closing worktree sessions.
license: MIT
---

# Use uncontainer

Requires the uncontainer CLI and tar on the host. Verified hosts are macOS ARM64 and Linux ARM64 with glibc. Git enables worktree detection. The host needs network access for the first Debian image download.

## Check the current code

Run from the directory whose contents the check needs. For example, to exercise a project that ships a shell test runner:

```sh
uncontainer run -- sh ./tests/run.sh
```

Substitute the project's actual command. Each run copies the current directory into `/work`, including ignored and untracked files. It returns the guest command's output and exit status, then discards guest changes. Edit source on the host and run again to test a fresh snapshot. Choose noninteractive commands. The guest has outbound networking disabled, so check that dependencies and Linux ARM64 tools are available before relying on them.

## Reuse state across commands

Use a session when later commands need earlier build outputs or a running service. From the target worktree:

```sh
uncontainer session list
uncontainer session open
uncontainer session exec -- sh -c 'echo ready > build-status'
uncontainer session exec -- cat build-status
```

Record the ID printed by `open`. Opening the same worktree reuses its session. Agents sharing that worktree also share its guest files and processes. Each command starts in `/work` at the copied worktree root. In a monorepo, select the app inside the guest, for example `sh -c 'cd apps/api && ./test.sh'`.

Later host edits enter a fresh `run` immediately. To refresh a persistent session, first account for any guest-only changes and services, then close and reopen it. Closing discards its guest state.

For a service, request the port when opening the session, for example `uncontainer session open --forward 8080:3000`. Start the service on guest port 3000 and connect from the host at `127.0.0.1:8080`. Pick distinct host ports for concurrent worktrees.

## Release resources

Use `session list` to inspect worktree paths, branches, uptime, host RSS and published ports. Close a session you created with `uncontainer session close <id>` when its work is done, even if its worktree has been deleted. If the user wants the session kept alive, report its ID and published ports. Coordinate before closing a session shared with another agent.

For cleanup across worktrees, preview with `uncontainer session prune --dry-run`. Running `uncontainer session prune` closes every listed candidate whose worktree is still missing or replaced. Use `close <id>` for a single session.
