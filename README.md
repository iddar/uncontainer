# unContainer

Run a CI check in a fresh Linux environment, or keep a session per Git worktree so a coding agent can build, start services, and run tests against the same files. unContainer runs the Linux kernel in WebAssembly through [unkernel](https://github.com/pithings/unkernel).

## Install

On macOS ARM64 or Linux ARM64 with glibc, install the latest release:

```sh
curl -fsSL https://raw.githubusercontent.com/iddar/uncontainer/main/install.sh | sh
```

The [installer](https://github.com/iddar/uncontainer/blob/main/install.sh) verifies the archive against the release's SHA-256 checksum and installs `uncontainer` in `~/.local/bin`. Add that directory to your PATH if needed. For manual downloads, see [GitHub Releases](https://github.com/iddar/uncontainer/releases). To build or contribute, see the [build guide](release/BUILD.md).

The current guest image is Debian ARM64. The host downloads it on first use and caches it for later runs. The host needs `tar` and the guest starts with outbound networking disabled. Install Git on the host for worktree and branch detection.

## Run a one-off check

From the project directory you want to test:

```sh
uncontainer run -- sh -ec 'pwd; uname -m; cat /etc/os-release'
```

The command starts in `/work` with a copy of the current directory, including uncommitted, untracked, and ignored files. Large directories such as `node_modules` count toward startup time and memory. Standard output, standard error, and the exit code are passed back to the caller. When the command finishes, its guest files are discarded.

## Keep a session for a worktree

```sh
uncontainer session open --forward 8080:3000
uncontainer session exec -- sh -c 'echo ready > build-status'
uncontainer session exec -- cat build-status
uncontainer session list
uncontainer session close
```

Opening a session copies the Git worktree root, or the current directory outside Git. Opening it again reuses the running session. Commands share guest files, processes, and localhost. If your service listens on guest port 3000, the example exposes it at `http://127.0.0.1:8080` on the host. Close and reopen the session to pick up later host edits.

`session list` shows the session ID, branch at startup, uptime, host process RSS, forwarded ports, and worktree path. Use `session close <id>` from any directory. A session can outlive its host worktree. Preview those sessions before closing them:

```sh
uncontainer session prune --dry-run
uncontainer session prune
```

Pruning closes sessions whose original worktree disappeared or whose path now points to a different directory.

## Install the agent skill

From the root of the project where your agent will work, run the command for your client.

**Codex**

```sh
curl -fsSL https://raw.githubusercontent.com/iddar/uncontainer/main/install.sh | sh -s -- --skill codex
```

**Claude Code**

```sh
curl -fsSL https://raw.githubusercontent.com/iddar/uncontainer/main/install.sh | sh -s -- --skill claude
```

The command installs the [skill](.agents/skills/uncontainer/SKILL.md) at `.agents/skills/uncontainer/SKILL.md` for Codex or `.claude/skills/uncontainer/SKILL.md` for Claude Code. Run it again to replace that file with the current version. Commit the file in your project to share it across worktrees. Install the CLI separately using the command above.

Start an agent in that project with `uncontainer` on its PATH. Try asking it to verify the current checkout in Linux, then build an artifact and verify it in a separate command. Persistent sessions require the agent's host sandbox to allow writes to the session registry and listening on a local Unix socket. A read-only sandbox can pass a one-off check with a cached guest image and still block session creation.

## License

unContainer's own code is available under the [MIT License](LICENSE). Standalone binaries include Bun and unkernel. See the [third-party notices](THIRD-PARTY.md) for their licenses and the [release instructions](release/README.md) for corresponding sources and relinking.
