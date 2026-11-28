---
name: uncontainer
description: Run CI checks in disposable Linux guests and reuse a guest per Git worktree for multi-command agent tasks with uncontainer. Use when testing a checkout with uncontainer, exposing a guest service, serving a worktree's dev app at a local HTTPS URL, or inspecting and closing worktree sessions.
license: MIT
---

# Use unContainer

Requires the uncontainer CLI and tar on the host. Verified hosts are macOS ARM64 and Linux ARM64 with glibc. Git enables worktree detection. The host needs network access to download each guest image on first use.

## Check the current code

Run from the directory whose contents the check needs. For example, to exercise a project that ships a shell test runner:

```sh
uncontainer run -- sh ./tests/run.sh
```

Substitute the project's actual command. Each run copies the current directory into `/work`, including ignored and untracked files. It returns the guest command's output and exit status, then discards guest changes. Edit source on the host and run again to test a fresh snapshot. Choose noninteractive commands. New guests start with outbound networking disabled, so check that dependencies and Linux ARM64 tools are available before relying on them.

If a task needs outbound access and the CLI help lists `--allow`, pass one rule per required host and TCP port when booting the guest. Use `--network full` for tasks that call for unrestricted outbound access.

When available, use `uncontainer profile list --json` to discover distro, CPU and outbound network settings before opening a session. If the project defines `uncontainer.json` and the CLI supports `--profile`, select a named CPU and network configuration with `run --profile NAME` or `session open --profile NAME`. Use `session list --json` to see the profile and effective settings of a running session.

When a profile lists `caches`, successful foreground commands save those named guest cache directories for other worktrees of the same project and distro. For uv, use online and offline profiles with `"caches": ["uv"]`. Run `uv sync --locked --offline` in the second guest after the first completes its online sync. Each guest has its own virtual environment.

When the CLI supports `--distro`, select Alpine for musl workloads with `--distro alpine` on `run` or `session open`. Debian is the default.

For Docker workloads, choose `--distro debian:docker` if the CLI advertises it. Use `--yes` for a noninteractive first download when the user has authorized it. A valid cached image works offline. Run `docker version` and `docker compose version` inside the guest to check readiness.

For parallel builds, check `uncontainer --help` for `--cpus N`. When available, pass it to `run` or `session open` at boot, for example `uncontainer run --cpus 4 -- make -j4`. A new guest defaults to one vCPU.

If the CLI advertises `--memory`, set guest RAM at boot with a value such as `512MiB` or `1GiB`. Read `memoryMiB` and `rssBytes` in `session list --json` for guest capacity and host resident usage.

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

For a service, request the port when opening the session, for example `uncontainer session open --forward 8080:3000`. Start the service on guest port 3000 and connect from the host at `127.0.0.1:8080`. If the CLI advertises `--publish`, use `--publish 3000` for concurrent worktrees and read the assigned host port from `session list --json`.

## Serve a dev app over HTTPS

When the CLI help lists `--https` (v0.4.0 and later), a `run` can serve a worktree's HTTP dev server at a stable `https://NAME.uncontainer.localhost` URL. Use it when the user wants to open the app in a browser, compare branches side by side, or needs HTTPS, HTTP/2 or WebSockets such as Vite HMR.

Local HTTPS needs one-time trust for the user's account. `uncontainer https enable` changes the system and browser trust stores, asks for confirmation and, on macOS, for the account password. Do not run `https enable` or `https disable` yourself. If `run --https` reports `Enable local HTTPS first`, ask the user to run `uncontainer https enable` and continue once they confirm.

Start the server from the target worktree as a long-running command, in the background or a separate terminal:

```sh
uncontainer run --https checkout:5173 -- ./node_modules/.bin/vite --port 5173 --strictPort
```

- The name uses lowercase letters, digits and hyphens. Reuse the same name when restarting so the URL stays the same. Omitting it (`--https 5173`) derives a stable name from the worktree path. A name already registered by another worktree is rejected, so pick a branch-specific one.
- Make the server listen on the guest port you passed and keep it fixed, for example with `--strictPort`. The proxy connects to `127.0.0.1` inside the guest, so the server must accept IPv4 loopback connections. If it binds only to `::1`, pass a host such as `--host 127.0.0.1`.
- The CLI prints the URL to stderr. Report that exact URL to the user. macOS serves on port 443; on Linux the URL includes the proxy port, 8443 by default.
- On Linux, if the CLI says `Start the listener in another terminal: uncontainer https proxy`, the URL only works while that proxy runs. Start it as a separate long-running process or ask the user to.
- Host edits to regular files are copied into the guest as you save, so the dev server's watcher picks them up. Changes under `node_modules`, `.git` or `.vite`, and symlinks, are not synced: restart the run after reinstalling dependencies.
- If the app exits, its URL returns 503 until a run with the same name starts again, possibly on a different guest port.
- `--https` works only with `run`, once per command. It does not apply to `session open`.

Stop the run when the user no longer needs the preview.

## Release resources

Use `session list` to inspect worktree paths, branches, uptime, host RSS and published ports. When the CLI advertises `session list --json`, use it to inspect `cpus`, `network.mode` and `network.allow` programmatically. Close a session you created with `uncontainer session close <id>` when its work is done, even if its worktree has been deleted. If the user wants the session kept alive, report its ID and published ports. Coordinate before closing a session shared with another agent.

To reclaim saved package downloads, run `uncontainer cache clean` from a worktree of the project. This clears all of its named caches across profiles and distros. Ordinary session closure keeps those downloads for the next agent.

For cleanup across worktrees, preview with `uncontainer session prune --dry-run`. Running `uncontainer session prune` closes every listed candidate whose worktree is still missing or replaced. Use `close <id>` for a single session.
