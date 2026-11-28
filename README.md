# unContainer

Run a CI check in a fresh Linux environment, or keep a session per Git worktree so a coding agent can build, start services, and run tests against the same files. unContainer runs the Linux kernel in WebAssembly through [unkernel](https://github.com/pithings/unkernel).

## Install

On macOS ARM64 or Linux ARM64 with glibc, install the latest release:

```sh
curl -fsSL https://raw.githubusercontent.com/iddar/uncontainer/main/install.sh | sh
```

The [installer](https://github.com/iddar/uncontainer/blob/main/install.sh) verifies the archive against the release's SHA-256 checksum and installs `uncontainer` in `~/.local/bin`. Add that directory to your PATH if needed. For manual downloads, see [GitHub Releases](https://github.com/iddar/uncontainer/releases). To build or contribute, see the [build guide](release/BUILD.md).

The default guest is Debian ARM64. Starting with v0.2.0, both host platforms also support Alpine ARM64. The host downloads each selected image on first use and caches it for later runs. The host needs `tar` and the guest starts with outbound networking disabled. Install Git on the host for worktree and branch detection.

On the first Alpine boot, the host prepares and caches a read-only image with `zstd` using pinned, checksum-verified Alpine packages. The build runs in a disposable guest without host administrator privileges. Later boots reuse the image offline. If the package mirror is unavailable and only the original image is cached, the CLI can use that image with host-side decoding.

## Updates

Run `uncontainer update --check` to see available changes and download sizes.
Run `uncontainer update` to apply them, or pass `--yes` in CI. The standalone
CLI checks registry.uncontainer.dev and downloads verified assets from GitHub
Releases. A combined update prepares images already cached for the current
kernel for use with the target CLI. Open guest sessions keep running.

Use `update cli --to vX.Y.Z` for a particular release and
`update image debian:docker --to vN` for a compatible Docker image revision.
Debian and Alpine follow the bundled unKernel version. Use `update image alpine`
or `update image debian` to download one explicitly.

## Run a one-off check

From the project directory you want to test:

```sh
uncontainer run -- sh -ec 'pwd; uname -m; cat /etc/os-release'
```

The command starts in `/work` with a copy of the current directory, including uncommitted, untracked, and ignored files. Large directories such as `node_modules` count toward startup time and memory. Standard output, standard error, and the exit code are passed back to the caller. When the command finishes, its guest files are discarded.

Use `--cpus N` on `run` or `session open` to set the CPU count. A fresh guest defaults to one vCPU and supports up to 16. For example, `uncontainer run --cpus 4 -- nproc` reports four. Opening an existing session without `--cpus` reuses its allocation. To change it, close the session and open a new one.

Use `--memory 512MiB` or `--memory 1GiB` to set the RAM shared by the guest kernel and all its processes. Both commands accept whole MiB from 128 MiB through 4 GiB. For example, `uncontainer session open --cpus 2 --memory 1GiB` starts a two-vCPU session with 1 GiB of guest RAM. Omitting the flag keeps the engine default for new guests. Changes require a new session.

In `session list --json`, `memoryMiB` is the guest allocation and `rssBytes` is the current resident size of the host worker, including runtime overhead. Older workers report `null` for guest RAM.

Choose the guest image at startup:

```sh
uncontainer run --distro alpine -- cat /etc/alpine-release
uncontainer session open --distro debian
```

Alpine uses musl and BusyBox; Debian uses glibc. Select the image that matches your project’s Linux binaries.

### Docker and Compose

Choose `debian:docker` for a Debian guest with Docker Engine and Compose preinstalled. Each session has its own daemon, images and volumes. Closing it discards that state. The prepared base image stays in the host cache for other worktrees.

```sh
uncontainer session open --distro debian:docker
uncontainer session exec -- docker version
uncontainer session exec -- docker compose version
uncontainer session close
```

On first use, unContainer reads the release manifest, shows the image download size and asks `Download now? [Y/n]`. Press Enter to accept or type `n` to cancel. The host verifies the SHA-256 before caching the image. The shared image lives under `$XDG_CACHE_HOME/uncontainer/images` (default `~/.cache/uncontainer/images`). Later sessions can use it offline. In CI, authorize the download explicitly with `uncontainer run --distro debian:docker --yes -- docker compose version`. Without a terminal, a missing image requires `--yes`.

Profiles accept `"distro": "debian:docker"`. The guest's outbound policy still applies to registry pulls. For multi-service Compose projects, use `network_mode: host` inside the guest and publish guest ports with `--publish`. The current guest kernel cannot create Compose's default bridge network.

## Local HTTPS for development

Run `uncontainer https enable` once per account. It checks for `mkcert`, explains the trust change and asks for confirmation. On macOS, install `mkcert` with `brew install mkcert`. Approve the macOS dialog with your account password. A user LaunchAgent owns the IPv4 and IPv6 loopback sockets on port 443.

On Linux, install `mkcert` and the NSS `certutil` utility (Debian package `libnss3-tools`). Enable HTTPS after opening your browser profile for the first time. The CLI installs the root in the account's Chromium NSS databases and existing Firefox profiles discovered under `~/.mozilla/firefox` and `~/.config/mozilla/firefox`. Restart the browser and run `uncontainer https proxy` in another terminal. The default Linux port is 8443. Use `https proxy --port PORT` to choose a free loopback port.

From each worktree, start its HTTP server in its own guest. For example, with Vite and its runtime installed in the guest:

```sh
# Checkout worktree
uncontainer run --https checkout:5173 -- ./node_modules/.bin/vite --port 5173 --strictPort

# Catalog worktree, in another terminal
uncontainer run --https catalog:5173 -- ./node_modules/.bin/vite --port 5173 --strictPort
```

Open the URLs printed by the CLI, such as `https://checkout.uncontainer.localhost/` or `https://catalog.uncontainer.localhost:8443/`. Supplying only the guest port generates a stable short name from the worktree path. The proxy supports HTTP/2, HTTP/1.1 and WebSockets. Vite uses ordinary HTTP with its default HMR client settings. Edits to regular source files in the current host directory are copied into the guest. Live updates skip symlinks, Git metadata, `node_modules` and `.vite`.

If Checkout exits, its URL returns 503. Restart it from the same worktree with the same name and its new guest port. The proxy checks each upstream connection against the registered command's guest PID namespace. Commands launched by the app belong to that instance. Other worktrees have their own registrations and guests.

The account's private CA is stored under `$XDG_DATA_HOME/uncontainer/https` (default `~/.local/share/uncontainer/https`). Keep the CA key private. To remove browser trust, stop the listener and delete the HTTPS keys, run `uncontainer https disable`. macOS may ask for the account password again during removal.

## Outbound network access

`run` and `session open` accept the same outbound network options. New guests default to `--network none`. For unrestricted outbound IPv4 TCP and DNS through the host, use `--network full`. For selected destinations, repeat `--allow HOST:PORT`:

```sh
uncontainer run --network full -- curl -fsS https://example.com
uncontainer session open --allow pypi.org:443 --allow files.pythonhosted.org:443
uncontainer session exec -- curl -fsS https://pypi.org/simple/idna/
```

The host resolves allowed names at boot and permits connections to those IPv4 addresses on the listed TCP ports for the guest's lifetime. Guest DNS answers only for listed names. Services sharing an allowed IP and port are reachable at that endpoint. Redirects to other destinations need their own entries. Full access includes endpoints reachable on the host's network, such as LAN services.

Opening an existing session without network options keeps its policy. To change it or refresh the resolved addresses, close and reopen the session. Use `--forward` separately for connections from the host into the guest.

## Project profiles

Define profiles in an optional `uncontainer.json` at the Git worktree root (the current directory outside Git). Put shared boot settings there:

```json
{
  "cacheMaxSize": "512MiB",
  "profiles": {
    "test": {
      "cpus": 2,
      "memory": "512MiB",
      "network": "none",
      "caches": ["uv"]
    },
    "deps": {
      "cpus": 2,
      "caches": ["uv"],
      "allow": ["pypi.org:443", "files.pythonhosted.org:443"]
    }
  }
}
```

```sh
uncontainer profile list --json
uncontainer run --profile test -- nproc
uncontainer session open --profile deps
uncontainer session list --json
```

The list reads the project configuration without starting a guest. It returns an array sorted by profile name with effective distro, CPU and network settings, plus `memoryMiB` when configured. An absent configuration or empty profiles object returns `[]`; invalid settings produce an error on stderr.

For guest commands, a profile is loaded only when you pass `--profile NAME`. Omitted settings default to Debian, one vCPU and offline networking. Explicit distro, CPU, memory and network flags override the corresponding profile settings, with a network override replacing the entire policy. Publish guest ports per worktree with `--publish`.

The JSON listing reports `profile` (null for sessions opened without one), effective `distro`, `cpus`, `network` and `forwards` from the running session. Editing the file affects future guests. Use plain `session open` to reuse an existing session, or close and reopen it to apply changed settings.

### Reuse downloads across worktrees

Each optional `caches` entry names a directory under the guest's `/home/user/.cache`. For example, with Linux `uv` and a compatible Python already available in both guests, the profiles above support this workflow:

```sh
# First worktree, with access to PyPI
uncontainer run --profile deps -- uv sync --locked

# Second worktree, with the same lockfile and networking disabled
uncontainer session open --profile test
uncontainer session exec -- uv sync --locked --offline
```

Each guest builds its own `.venv`. An offline sync requires all needed packages to have been cached. Both JSON listings include the selected cache names. Profiles without `caches` skip this feature entirely.

The host streams new snapshots as Zstandard-compressed tar archives (`.tar.zst`). Debian and Alpine extract them inside the guest. Older images without `zstd` stream decompression on the host and still extract files inside the guest. Existing `.tar.gz` snapshots remain readable and migrate after a successful publication.

The host keeps one compressed snapshot per name, Git repository, guest distro and architecture under `$XDG_CACHE_HOME/uncontainer/projects` (default `~/.cache/uncontainer/projects`). Worktrees of the same repository can read and update these snapshots. Guests refresh their private copy before a foreground command and archive it after successful commands, so large caches add overhead. If two guests update the same snapshot concurrently, the first publication wins. Use these directories for disposable downloads.

Set the top-level `cacheMaxSize` in the **primary checkout** to budget retained compressed snapshots across all worktrees and guest variants. Outside Git, set it at the project root. The budget is optional. When opening a cache-enabled guest or publishing a snapshot, unContainer applies the limit and evicts older snapshots first. An individual snapshot larger than the budget is skipped. Use `0B` to retain no snapshots. Temporary archives, cache metadata and downloaded distro images fall outside this budget.

Run `uncontainer cache stats --json` from any worktree to inspect `retainedBytes`, `limitBytes` and the size of each snapshot. A lowered limit takes effect at the next cache-enabled boot or publication. When upgrading, reopen cache-writing sessions so all workers enforce the same budget.

For npm and Cargo, set `"caches": ["npm", "cargo"]` in both profiles and allow HTTPS to `registry.npmjs.org`, `index.crates.io` and `static.crates.io` in the online profile for public registry dependencies. With npm, Cargo and the Rust toolchain available in both guests, run these commands **inside** their respective sessions:

|       | Online worktree                                  | Offline worktree                                           |
| ----- | ------------------------------------------------ | ---------------------------------------------------------- |
| npm   | `npm ci --cache ~/.cache/npm`                    | `npm ci --offline --cache ~/.cache/npm`                    |
| Cargo | `CARGO_HOME=~/.cache/cargo cargo build --locked` | `CARGO_HOME=~/.cache/cargo cargo build --locked --offline` |

Each guest creates its own `node_modules` and `target`. Keep registry credentials outside the shared Cargo home.

Closing a session discards its workspace (including `node_modules` and `target`) and keeps the project downloads for other worktrees. To reclaim the downloads too, run this from **any worktree of that project**:

```sh
uncontainer cache clean
```

This removes saved caches for all profiles and distros of that project. An open guest resets its named cache directories before its next foreground command. A command already in progress can finish with the old cache. To rebuild offline after cleaning, warm the cache again in a network-enabled guest.

## Keep a session for a worktree

```sh
uncontainer session open --forward 8080:3000
uncontainer session exec -- sh -c 'echo ready > build-status'
uncontainer session exec -- cat build-status
uncontainer session list
uncontainer session close
```

Opening a session copies the Git worktree root, or the current directory outside Git. Opening it again reuses the running session. Commands share guest files, processes, and localhost. If your service listens on guest port 3000, the example exposes it at `http://127.0.0.1:8080` on the host. Close and reopen the session to pick up later host edits.

For concurrent worktrees, use `uncontainer session open --publish 3000`. The OS assigns a free loopback TCP port and unContainer prints the mapping to stderr. Use the printed host port for the lifetime of the session, including when reopening the same worktree. For a fixed host port use `--publish 8080:3000` (also spelled `--forward 8080:3000`). Both forms also work with `run`. Repeat the flag to publish more services.

`session list` shows the session ID, branch at startup, uptime, host process RSS, vCPU count, outbound network policy (including every allowed host and TCP port), forwarded ports, and worktree path. Use `uncontainer session list --json` for an array of sessions, or `[]` when empty. Each record includes numeric `cpus`, `uptimeSeconds` and `rssBytes`, plus separate `network.allow` (outbound host/port pairs) and `forwards` (published host/guest port pairs). Use `session close <id>` from any directory. A session can outlive its host worktree. Preview those sessions before closing them:

```sh
uncontainer session prune --dry-run
uncontainer session prune
```

Pruning closes sessions whose original worktree disappeared or whose path now points to a different directory.

## Install the agent skill

From your project root, install the skill with:

```sh
npx skills add iddar/uncontainer
```

To select both Codex and Claude Code without prompts, use `npx skills add iddar/uncontainer --skill uncontainer -a codex claude-code -y`. Install the CLI separately using the command above.

Start an agent in that project with `uncontainer` on its PATH. Try asking it to verify the current checkout in Linux, then build an artifact and verify it in a separate command. Persistent sessions require the agent's host sandbox to allow writes to the session registry and listening on a local Unix socket. A read-only sandbox can pass a one-off check with a cached guest image and still block session creation.

See the [changelog](CHANGELOG.md) for release history and upcoming changes.

## License

unContainer's own code is available under the [MIT License](LICENSE). Standalone binaries include Bun and unkernel. See the [third-party notices](THIRD-PARTY.md) for their licenses and the [release instructions](release/README.md) for corresponding sources and relinking.
