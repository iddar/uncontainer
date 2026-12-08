# Changelog

## Unreleased

## 0.5.1 - 2026-12-08

### Changed

- New sessions boot Linux 7.3.8 with unkernel `0.3.0-261208-e33fa0c`. The standard guest images use Debian 13.7 and Alpine 3.24.4.
- The optional `debian:docker` guest uses image revision 2, built for this kernel. Run `uncontainer update` to upgrade the CLI and your installed Docker image together.

## 0.5.0 - 2026-11-28

### Added

- Check and apply CLI and guest image updates from the public release registry with `uncontainer update`.
- Explore commands and examples with `--help` or `-h` at any command level. Use `--version` to identify the CLI build.

## 0.4.0 - 2026-11-28

### Added

- Serve a worktree at a stable HTTPS URL with `uncontainer run --https [NAME:]GUEST_PORT`. Vite hot updates travel over WebSockets. Restarting a registered app can reuse its URL with a different guest port.
- Enable or remove local HTTPS trust for the current account with `uncontainer https enable` and `disable`. macOS uses a user launch agent on port 443. Linux provides a foreground proxy on port 8443 by default.
- Stream project caches to `.tar.zst` on the host. Restore in Debian and the updated Alpine guest, with host-side decoding for older images and continued support for `.tar.gz` snapshots.

## 0.3.0 - 2026-11-28

### Added

- Run Docker Engine and Compose in the optional `debian:docker` guest. On first use, the CLI shows the image size and asks before downloading. CI and agents can pass `--yes`. Worktrees share the verified base image and keep separate Docker state.
- Set guest RAM with `--memory` or the profile's `memory` setting. Session listings show guest capacity alongside host RSS.
- Budget retained project cache snapshots with `cacheMaxSize` and inspect their sizes with `cache stats --json`.
- Assign a free host TCP port with `--publish GUEST` on runs and sessions.

## 0.2.0 - 2026-11-27

### Added

- Choose Debian or Alpine ARM64 and allocate 1–16 vCPUs on `run` and `session open`. New guests default to Debian and one vCPU.
- Control outbound access with `--network none` (default), `--network full` or repeatable `--allow HOST:PORT` rules.
- Define named profiles in `uncontainer.json`, discover them with `profile list --json` and select one with `--profile NAME`.
- Inspect a running session's effective distro, profile, vCPUs, cache names, network rules and forwarded ports with `session list --json`.
- Reuse named dependency caches across worktrees of the same project and distro while keeping installed dependencies and build outputs private to each guest. Run `cache clean` to clear project downloads.
- Install a checksum-verified binary on macOS ARM64 or Linux ARM64 with glibc using the shell installer. The installer can also add the agent skill to a Codex or Claude Code project.

## 0.1.0 - 2026-11-27

### Added

- Run a command in a disposable Linux environment or reuse a session per Git worktree.
- Forward service ports, inspect active sessions and close sessions whose worktrees have been removed.
- Download standalone macOS ARM64 and Linux ARM64 binaries with checksums, notices and corresponding sources.
