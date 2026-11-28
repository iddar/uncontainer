# uncontainer

Run commands against a disposable copy of your project in Debian ARM64. Use a fresh Linux environment for a CI check, or keep one session per Git worktree so an agent can build, start services, and run tests against the same files. Bun runs the Linux kernel in WebAssembly through [unkernel](https://github.com/pithings/unkernel).

## Build and install

The standalone executable includes Bun, the CLI, the unkernel SDK, and the Wasm kernel. Building from source requires Bun 1.4.4 or later. The verified host targets are macOS ARM64 and Linux ARM64 with glibc.

If you have a release archive, verify it against the accompanying `SHA256SUMS`, extract it, and copy the `uncontainer` executable to a directory on your PATH. For example, on Apple silicon:

```sh
grep '  uncontainer-darwin-arm64\.tar\.gz$' SHA256SUMS | shasum -a 256 -c -
tar -xzf uncontainer-darwin-arm64.tar.gz
mkdir -p "$HOME/.local/bin"
install -m 755 uncontainer-darwin-arm64/uncontainer "$HOME/.local/bin/uncontainer"
```

To build from the repository instead, choose the target where you will **run** the CLI:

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

The host needs `tar`. Install Git for worktree and branch detection. The first run downloads the Debian image into the host's unkernel cache. The guest starts with outbound networking disabled. Source and binary builds can cache separate copies of the same image.

## Run a one-off check

From the project directory you want to test:

```sh
uncontainer run -- sh -ec 'pwd; uname -m; getconf GNU_LIBC_VERSION'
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

Install the CLI using the instructions above. From the uncontainer source checkout, copy the [skill](.agents/skills/uncontainer/SKILL.md) into the project where your agent will work. For Codex:

```sh
project=/absolute/path/to/your-project
mkdir -p "$project/.agents/skills"
cp -R .agents/skills/uncontainer "$project/.agents/skills/"
```

For Claude Code, use `$project/.claude/skills/` as the destination instead. Commit the skill in the target project to make it available in new worktrees. [Claude Code skill locations](https://code.claude.com/docs/en/skills)

Start an agent in that project with `uncontainer` on its PATH. Try asking it to verify the current checkout in Debian ARM64, then build an artifact and verify it in a separate command. Persistent sessions require the agent's host sandbox to allow writes to the session registry and listening on a local Unix socket. A read-only sandbox can pass a one-off check with a cached guest image and still block session creation.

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

uncontainer's own code is available under the [MIT License](LICENSE). Standalone binaries include Bun and unkernel. See the [third-party notices](THIRD-PARTY.md) for their licenses and the [release instructions](release/README.md) for corresponding sources and relinking.
