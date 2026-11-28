# Build unContainer from source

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
