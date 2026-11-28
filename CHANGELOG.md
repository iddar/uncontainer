# Changelog

## Unreleased

### Added

- Apply host source edits to an open Git worktree session with `session sync`. Conflicts identify guest edits before synchronization.

### Changed

- Skip recompressing unchanged project caches after foreground commands and stream changed snapshots through host gzip.
- Query up to eight workers concurrently in `session list` while preserving worktree order.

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
