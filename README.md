# unContainer

Run a CI check in a fresh Linux environment, or keep a session per Git worktree so a coding agent can build, start services, and run tests against the same files. unContainer runs the Linux kernel in WebAssembly through [unkernel](https://github.com/pithings/unkernel).

## Install from GitHub Releases

Choose the archive for your host from [GitHub Releases](https://github.com/iddar/uncontainer/releases). Each standalone executable includes Bun, the CLI, the unkernel SDK, and the Wasm kernel.

| Host                   | Archive                           |
| ---------------------- | --------------------------------- |
| macOS on Apple silicon | `uncontainer-darwin-arm64.tar.gz` |
| Linux ARM64 with glibc | `uncontainer-linux-arm64.tar.gz`  |

Download the archive and `SHA256SUMS` from the same release. In the download directory, run the following with `target=darwin-arm64` or `target=linux-arm64`:

```sh
(
  set -eu
  target=darwin-arm64
  archive="uncontainer-$target.tar.gz"
  awk -v file="$archive" '$2 == file' SHA256SUMS | shasum -a 256 -c -
  tar -xzf "$archive"
  mkdir -p "$HOME/.local/bin"
  install -m 755 "uncontainer-$target/uncontainer" "$HOME/.local/bin/uncontainer"
)
export PATH="$HOME/.local/bin:$PATH"
uncontainer --help
```

The current guest image is Debian ARM64. The host downloads it on first use and caches it for later runs. The host needs `tar` and the guest starts with outbound networking disabled. Install Git on the host for worktree and branch detection.

## Build from source

With Bun 1.4.4 or later installed, choose the target where you will run the CLI:

```sh
bun install --frozen-lockfile

# macOS on Apple silicon
bun run build:bin --target=bun-darwin-arm64 --outfile dist/uncontainer-darwin-arm64

# Linux ARM64 with glibc
bun run build:bin --target=bun-linux-arm64 --outfile dist/uncontainer-linux-arm64
```

Copy the matching binary to a directory on your PATH under the name `uncontainer`. For example, on macOS:

```sh
mkdir -p "$HOME/.local/bin"
install -m 755 dist/uncontainer-darwin-arm64 "$HOME/.local/bin/uncontainer"
export PATH="$HOME/.local/bin:$PATH"
uncontainer --help
```

Source and binary builds can cache separate copies of the guest image.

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

Install the CLI using the instructions above. From the unpacked release directory or the unContainer source checkout, copy the [skill](.agents/skills/uncontainer/SKILL.md) into the project where your agent will work. For Codex:

```sh
project=/absolute/path/to/your-project
mkdir -p "$project/.agents/skills"
cp -R .agents/skills/uncontainer "$project/.agents/skills/"
```

For Claude Code, use `$project/.claude/skills/` as the destination instead. Commit the skill in the target project to make it available in new worktrees. [Claude Code skill locations](https://code.claude.com/docs/en/skills)

Start an agent in that project with `uncontainer` on its PATH. Try asking it to verify the current checkout in Linux, then build an artifact and verify it in a separate command. Persistent sessions require the agent's host sandbox to allow writes to the session registry and listening on a local Unix socket. A read-only sandbox can pass a one-off check with a cached guest image and still block session creation.

## Development

`src/cli.ts` is the entry point for both source runs and standalone builds. To run it against a different project without installing a binary, invoke Bun with the absolute path to that file from the target directory.

| Command                  | Purpose                                                         |
| ------------------------ | --------------------------------------------------------------- |
| `bun run cli --help`     | Run the TypeScript CLI from this repository                     |
| `bun test`               | Exercise ephemeral runs and session lifecycle                   |
| `bun check`              | Type-check the source, tests, and probes                        |
| `bun fmt --check`        | Check formatting; use `bun fmt` to apply it                     |
| `bun run build`          | Generate JavaScript modules in `dist/` for execution with Bun   |
| `bun run probe`          | Boot Debian and report the guest architecture and glibc version |
| `bun run probe:services` | Check connectivity and port isolation across two sessions       |

Integration tests boot real guests and can download the Debian image on their first run. The `benchmarks/` directory contains the session reuse and memory benchmarks. To run the Debian probe on Node 24 for comparison, use `bun run probe:node`.

## License

unContainer's own code is available under the [MIT License](LICENSE). Standalone binaries include Bun and unkernel. See the [third-party notices](THIRD-PARTY.md) for their licenses and the [release instructions](release/README.md) for corresponding sources and relinking.
