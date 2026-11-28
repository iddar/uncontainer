import { brand, command, meta, snippet } from "./components.mjs";

const github = "https://github.com/iddar/uncontainer";

const block = (...lines) => command(lines.join("\n"), true);
const h2 = (id, title) => `<h2 id="${id}" tabindex="-1">${title}</h2>`;
const note = (html) => `<blockquote>${html}</blockquote>`;
const table = (head, rows) =>
  `<div class="table-wrap"><table class="doc-table"><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      ([first, ...rest]) =>
        `<tr><th scope="row">${first}</th>${rest.map((cell) => `<td>${cell}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;

// Numbered headings for step-by-step guides.
function steps(list) {
  return (index) => h2(list[index][0], `${index + 1}. ${list[index][1]}`);
}

const pages = {};

pages.overview = {
  path: "/docs/",
  label: "Overview",
  title: "unContainer documentation",
  lead: "unContainer gives each Git worktree its own disposable Linux guest, running inside an ordinary process on your host. Use it for one-off checks, or keep a session so builds and services survive between commands.",
  body: () => `${h2("first-run", "Your first run")}
<p>After <a href="/docs/install/">installing the CLI</a>, run a command from any project directory:</p>
${block("uncontainer run -- uname -m")}<samp>aarch64</samp>
<p>unContainer copied the current directory into <code>/work</code> inside a Debian guest, ran the command there and passed back its output and exit code. When the command finished, the guest and everything it wrote were discarded.</p>
${h2("run-or-session", "Run or session?")}
${table(
  ["", "<code>run</code>", "<code>session</code>"],
  [
    ["Lifetime", "One command", "Until you close it"],
    ["State", "Discarded at exit", "Files and processes kept between commands"],
    [
      "Host edits",
      "Every run sees a fresh copy",
      "Enter when you close and reopen",
    ],
    [
      "Use it for",
      "CI-style checks, linters, test suites",
      "Builds reused by tests, running services, agent handoffs",
    ],
  ],
)}
${h2("keep-a-session", "Keep a session")}
<p>A session belongs to the Git worktree you open it from. Commands run with <code>session exec</code> share its files, processes and localhost.</p>
${block("uncontainer session open --publish 3000", "uncontainer session exec -- sh -c 'echo ready > build-status'", "uncontainer session exec -- cat build-status", "uncontainer session close")}
${h2("next", "Where to go next")}
<div class="doc-cards">
<a href="/docs/guides/worktrees/"><strong>Guides</strong><span>Step-by-step: two worktrees, two agents, shared downloads, Docker Compose.</span></a>
<a href="/docs/concepts/storage/"><strong>Concepts</strong><span>How sessions live and end, where data is stored, and what the guest can reach.</span></a>
<a href="/docs/reference/cli/"><strong>Reference</strong><span>Every command and flag, <code>uncontainer.json</code>, and the JSON outputs.</span></a>
</div>`,
};

pages.install = {
  path: "/docs/install/",
  label: "Install",
  title: "Install unContainer",
  lead: "Install the CLI with one command, then add the agent skill to the projects where Codex or Claude Code should use it.",
  body: () => `${h2("requirements", "Requirements")}
<ul><li>macOS ARM64, or Linux ARM64 with glibc.</li><li><code>tar</code> on the host. Git enables worktree and branch detection.</li><li>Network access on the host the first time each guest image is used.</li><li>Optional: <code>mkcert</code> for <a href="/docs/guides/https/">local HTTPS</a>.</li></ul>
${h2("install-cli", "Install the CLI")}
${block("curl -fsSL https://uncontainer.dev/install | sh")}
<p>The installer verifies the release archive against its SHA-256 checksum and installs <code>uncontainer</code> in <code>~/.local/bin</code>. Add that directory to your <code>PATH</code> if your shell doesn’t already include it. For manual downloads, use <a href="/releases">GitHub Releases</a>. To upgrade later, run <code>uncontainer update</code>; see <a href="/docs/update/">Update</a>.</p>
${h2("first-run", "Check the install")}
${block("uncontainer run -- uname -m")}<samp>aarch64</samp>
<p>The first run downloads the Debian guest image and caches it. Later runs start from the cache, offline included. Alpine and the optional <code>debian:docker</code> image are downloaded the first time you select them.</p>
${h2("agent-skill", "Add the agent skill")}
<p>The skill teaches Codex and Claude Code when to use a fresh run, when to keep a session, and to close what they open. From your project root:</p>
${block("npx skills add iddar/uncontainer")}
<p>To select both agents without prompts:</p>
${block("npx skills add iddar/uncontainer --skill uncontainer -a codex claude-code -y")}
${note("<strong>Agent sandboxes.</strong> Persistent sessions need the agent’s sandbox to allow writes to the session registry and listening on a local Unix socket. A read-only sandbox can still pass a one-off <code>run</code> with a cached image, but cannot open sessions.")}
${h2("build-from-source", "Build from source")}
<p>To build or contribute, see the <a href="${github}/blob/main/release/BUILD.md">build guide ↗</a>.</p>`,
};

pages.update = {
  path: "/docs/update/",
  label: "Update",
  title: "Update unContainer",
  lead: "Preview what would download, then update the CLI and the guest images you use in one step. Every file is checked before it replaces anything.",
  body: () => `${h2("check", "See what would change")}
<p><code>update</code> is available from v0.5.0. On an earlier version, run the <a href="/docs/install/">installer</a> once more to get the latest release.</p>
${block("uncontainer --version", "uncontainer update --check")}
<p><code>--check</code> lists each component that would change, such as <code>CLI v0.4.0 → v0.5.0</code> or a new <code>debian:docker</code> revision, with its download size and the total. Components already current are listed as installed. Nothing is downloaded.</p>
${h2("apply", "Update")}
${block("uncontainer update")}
<p>Shows the same plan and asks before applying it. Pass <code>--yes</code> to skip the prompt; it is required when there is no terminal, as in CI or an agent.</p>
${block("uncontainer update --yes")}
<p>Without a scope, <code>update</code> covers the CLI and every guest image you already have cached. Narrow it to one part:</p>
${block("uncontainer update cli", "uncontainer update image alpine", "uncontainer update image debian:docker")}
${h2("pin", "Pin or roll back")}
<p>Select an exact CLI release or <code>debian:docker</code> revision with <code>--to</code>. Older releases are accepted, so this also rolls back.</p>
${block("uncontainer update cli --to v0.3.0", "uncontainer update image debian:docker --to v1")}
${h2("images", "Guest images follow the kernel")}
<p>Each CLI release boots one unKernel, and each guest image is built for one unKernel. When an update moves the CLI to a different unKernel, it prepares matching images for the distros you have cached in the same step, so the next run doesn’t stop to download. Images you haven’t used are still fetched on first use.</p>
${h2("verification", "How downloads are checked")}
<ol><li><strong>Metadata.</strong> The CLI reads release metadata from the <a href="https://registry.uncontainer.dev/">unContainer registry</a>: the stable release, or the tag you pass with <code>--to</code>.</li>
<li><strong>Source.</strong> Each download URL must be the exact GitHub Releases address for that tag. Anything else is rejected, along with a size or SHA-256 that isn’t well formed.</li>
<li><strong>Bytes.</strong> Files download to a staging directory and must match the expected size and SHA-256 before anything is extracted.</li>
<li><strong>Swap.</strong> The new binary replaces the old one with a single rename, and only if the installed binary didn’t change in the meantime. A new image revision is activated together with the CLI.</li></ol>
${note("<strong>Source checkouts.</strong> Updating the CLI replaces the standalone binary that the installer put in place. Running from a source checkout with <code>bun</code>, <code>update --check</code> still shows the plan, but applying a CLI update fails: pull and rebuild instead.")}
<p>The registry lists every release and image with its checksums, and exposes them as static JSON at <a href="https://registry.uncontainer.dev/v1/index.json">/v1/index.json</a>.</p>`,
};

const worktreeSteps = [
  ["create-worktrees", "Create the worktrees on the host"],
  ["open-first-guest", "Work inside the first guest"],
  ["switch-worktrees", "Switch branches by switching directories"],
  ["reuse-session", "Return to the first session"],
  ["clean-up", "Close the sessions and remove the checkouts"],
];
pages.worktrees = {
  path: "/docs/guides/worktrees/",
  label: "Two worktrees, two sessions",
  title: "Two worktrees, two Linux sessions",
  lead: "Use one terminal to check out two branches, build in one Linux guest, and verify that the other guest has its own state.",
  body: () => {
    const heading = steps(worktreeSteps);
    return `<p>Start inside a local Git repository with at least one commit. You’ll need Git, tar and the <a href="/docs/install/">unContainer CLI</a> on a supported host. Pick unused branch names and sibling directories for this exercise.</p>
${heading(0)}
<p>Git creates each directory and checks out a new branch at the current commit. Your original checkout stays where it is. Uncommitted edits in it stay there too. Keep this terminal open so the path variables remain available.</p>
${block("repo=$(git rev-parse --show-toplevel)", 'api="$repo/../uc-demo-api"', 'review="$repo/../uc-demo-review"', 'git -C "$repo" worktree add -b uc-demo/api "$api" HEAD', 'git -C "$repo" worktree add -b uc-demo/review "$review" HEAD', 'git -C "$repo" worktree list')}
<p>You should see your original checkout plus entries for <code>uc-demo/api</code> and <code>uc-demo/review</code>.</p>
${heading(1)}
<p>Change directories on the host to select the API worktree. Opening the session copies that checkout into <code>/work</code>. The shell after <code>session exec --</code> runs inside Linux.</p>
${block('cd "$api"', "uncontainer session open --publish 3000", "uncontainer session exec -- pwd", "uncontainer session exec -- ls -a")}
<p>Expect <code>/work</code> and your project files. Make a small stand-in for a build artifact, then read it in a separate invocation. You should see <code>API build ready</code>.</p>
${block("uncontainer session exec -- sh -c 'echo \"API build ready\" > /tmp/uc-demo-artifact'", "uncontainer session exec -- cat /tmp/uc-demo-artifact")}
${heading(2)}
<p>Open the review guest and check for the artifact. Both guests can publish port 3000 because each gets its own loopback port on the host.</p>
${block('cd "$review"', "uncontainer session open --publish 3000", "uncontainer session exec -- sh -c 'test ! -e /tmp/uc-demo-artifact && echo \"Separate guest\"'", "uncontainer session list --json")}
<p>Expect <code>Separate guest</code>. Find each worktree’s path in the session list and compare its <code>forwards</code> entries. If you start your project’s server on guest port 3000, reach that specific branch at <code>127.0.0.1</code> using its assigned host port.</p>
${heading(3)}
${block('cd "$api"', "uncontainer session open", "uncontainer session exec -- cat /tmp/uc-demo-artifact")}
<p>You should see <code>API build ready</code> again. For real work, edit source in the host worktree. Use <code>uncontainer run -- …</code> to check a fresh copy, or close and reopen the session to pick up later host edits. Save any needed guest output before closing.</p>
${heading(4)}
<p>When you’re done with both guests, close each one from its worktree. Return to the original checkout before asking Git to remove the two directories.</p>
${block('cd "$api"', "uncontainer session close", 'cd "$review"', "uncontainer session close", 'cd "$repo"', 'git worktree remove "$api"', 'git worktree remove "$review"', "git worktree list")}
<p>The two branch names remain available in Git. If Git reports local changes during removal, inspect and save the work you want to keep.</p>`;
  },
};

function agentBrief(branch, version) {
  return `<h3>Agent ${version} · <code>demo/${branch}</code></h3>
<p>Open ${branch} as the working directory in its own Codex or Claude Code chat. Give it this prompt:</p>
<blockquote>Use the uncontainer skill. Confirm that your current branch is demo/${branch}. Edit public/index.html on the host so its heading reads “${version} preview”. Commit that change on this branch. Then open a fresh Debian session for this worktree with <code>uncontainer session open --publish 3000</code>. Start the preview with <code>uncontainer session exec -- sh -c 'perl server.pl &lt;/dev/null &gt;/tmp/preview.log 2&gt;&amp;1 &amp;'</code>. Read the assigned host port from this worktree’s entry in <code>uncontainer session list --json</code>. Fetch the URL from the host and check the heading. Leave the session running and report the branch, session ID, URL and heading.</blockquote>`;
}

const agentSteps = [
  ["prepare-app", "Give both agents the same starting point"],
  ["start-agents", "Start one chat in each worktree"],
  ["compare-previews", "Test both versions from the host"],
  ["finish-review", "Finish the review"],
];
pages.agents = {
  path: "/docs/guides/agents/",
  label: "Compare two agent previews",
  title: "Compare two agent previews",
  lead: "Give two coding agents the same starting app. Each changes a heading on its own branch, serves the result on guest port 3000, and hands you a different local URL.",
  body: () => {
    const heading = steps(agentSteps);
    return `<p>You’ll need the unContainer CLI on a supported host, Git, curl, jq, npx, and two Codex or Claude Code chats able to run local commands. The first guest boot needs network access on the host. The demo app uses Perl from the default Debian guest.</p>
${heading(0)}
<p>From a parent directory, create a small local repository using fresh directory and branch names. Keep this terminal open for the final comparison.</p>
${block("mkdir uc-agent-demo && cd uc-agent-demo", "git init", "mkdir public", "echo '<h1>Original preview</h1>' > public/index.html")}
<p>Save <a href="./server.pl" download="server.pl">the demo HTTP server</a> as <code>server.pl</code> in the repository root. Install the skill at project scope and commit the baseline so both worktrees inherit it.</p>
${block("npx skills add iddar/uncontainer --skill uncontainer -a codex claude-code -y", "git add .", 'git commit -m "Add preview app and unContainer skill"', "repo=$(pwd -P)", "git worktree add -b demo/amber ../amber HEAD", "git worktree add -b demo/slate ../slate HEAD")}
${heading(1)}
<p>Open the two sibling directories as existing checkouts. Each agent edits its host file before opening its guest, so the Linux snapshot includes its version. Both can work at the same time.</p>
${agentBrief("amber", "Amber")}${agentBrief("slate", "Slate")}
${heading(2)}
<p>Back in the original terminal, look up each worktree by its full path and guest port. Use the actual URLs printed here in two browser tabs. The addresses stay valid while the sessions are running.</p>
${block("preview_url() {", '  tree=$(cd "$1" && pwd -P) || return 1', '  port=$(uncontainer session list --json | jq -er --arg tree "$tree" \'', "    .[] | select(.worktree == $tree) | .forwards[]", "    | select(.guest == 3000) | .host') || return 1", '  printf "http://127.0.0.1:%s/\\n" "$port"', "}", 'amber_url=$(preview_url "$repo/../amber")', 'slate_url=$(preview_url "$repo/../slate")', 'printf "Amber: %s\\nSlate: %s\\n" "$amber_url" "$slate_url"')}
${block('curl -fsS --retry 5 --retry-all-errors --retry-delay 1 "$amber_url" | grep -F "Amber preview"', 'curl -fsS --retry 5 --retry-all-errors --retry-delay 1 "$slate_url" | grep -F "Slate preview"')}
<p>Both checks should match. Each guest has its own listener on port 3000. Publishing without a host port lets the OS assign two different loopback ports. If a check fails, compare the worktree paths and ports with the agents’ reports. If the server failed to start, inspect <code>/tmp/preview.log</code> with <code>session exec -- cat</code> from that worktree.</p>
${heading(3)}<p>Once the agents are done and you’ve compared both pages, stop their sessions and remove the checkouts. The two commits remain on their branches for inspection.</p>
${block('(cd "$repo/../amber" && uncontainer session close)', '(cd "$repo/../slate" && uncontainer session close)', 'git -C "$repo" worktree remove ../amber', 'git -C "$repo" worktree remove ../slate', 'git -C "$repo" diff demo/amber demo/slate -- public/index.html')}`;
  },
};

pages.caches = {
  path: "/docs/guides/caches/",
  label: "Share dependency downloads",
  title: "Share dependency downloads across worktrees",
  lead: "Download packages once in a networked worktree, then install them offline in every other worktree of the same project. Installed dependencies stay private to each guest.",
  body: () => `${h2("profiles", "Define an online and an offline profile")}
<p>Create <code>uncontainer.json</code> at the worktree root. Each <code>caches</code> entry names a directory under the guest’s <code>/home/user/.cache</code>.</p>
${snippet(
  `{
  "cacheMaxSize": "512MiB",
  "profiles": {
    "deps": {
      "cpus": 2,
      "caches": ["uv"],
      "allow": ["pypi.org:443", "files.pythonhosted.org:443"]
    },
    "test": {
      "cpus": 2,
      "memory": "512MiB",
      "network": "none",
      "caches": ["uv"]
    }
  }
}`,
  "uncontainer.json",
)}
<p>Check what the CLI sees:</p>
${block("uncontainer profile list --json")}
${h2("warm", "Warm the cache once")}
<p>With <code>uv</code> and a compatible Python available in the guest, sync from PyPI in the first worktree:</p>
${block("uncontainer run --profile deps -- uv sync --locked")}
${h2("offline", "Install offline everywhere else")}
<p>In a second worktree with the same lockfile, the network stays off:</p>
${block("uncontainer session open --profile test", "uncontainer session exec -- uv sync --locked --offline")}
<p>Each guest builds its own <code>.venv</code>. An offline sync works only if every needed package was cached by an earlier online run.</p>
${h2("npm-cargo", "npm and Cargo")}
<p>Set <code>"caches": ["npm", "cargo"]</code> in both profiles and allow HTTPS to <code>registry.npmjs.org</code>, <code>index.crates.io</code> and <code>static.crates.io</code> in the online one. Run these inside the respective sessions:</p>
${table(
  ["", "Online worktree", "Offline worktree"],
  [
    [
      "npm",
      "<code>npm ci --cache ~/.cache/npm</code>",
      "<code>npm ci --offline --cache ~/.cache/npm</code>",
    ],
    [
      "Cargo",
      "<code>CARGO_HOME=~/.cache/cargo cargo build --locked</code>",
      "<code>CARGO_HOME=~/.cache/cargo cargo build --locked --offline</code>",
    ],
  ],
)}
<p>Each guest creates its own <code>node_modules</code> and <code>target</code>. Keep registry credentials outside the shared Cargo home.</p>
${h2("how", "How sharing works")}
<ul><li>The host keeps one compressed snapshot per cache name, Git repository, guest distro and architecture.</li>
<li>A guest refreshes its private copy before each foreground command and archives it after successful commands.</li>
<li>If two guests update the same snapshot at once, the first publication wins. Use these directories for disposable downloads only.</li>
<li>Large caches add time to each command. Budget them with <code>cacheMaxSize</code>, described in <a href="/docs/concepts/storage/#budget">Where data lives</a>.</li></ul>
${h2("clean", "Start over")}
${block("uncontainer cache clean")}
<p>Removes the saved caches for every profile and distro of the project. To rebuild offline afterwards, warm the cache again from a networked guest.</p>`,
};

pages.docker = {
  path: "/docs/guides/docker/",
  label: "Docker and Compose",
  title: "Run Docker and Compose per worktree",
  lead: "The debian:docker guest ships Docker Engine and Compose. Each session gets its own daemon, images and volumes, and closing the session discards them.",
  body: () => `${h2("open", "Open a Docker session")}
${block("uncontainer session open --distro debian:docker --network full --publish 3000", "uncontainer session exec -- docker version", "uncontainer session exec -- docker compose version")}
<p>On first use, unContainer reads the release manifest, shows the image download size and asks <code>Download now? [Y/n]</code>. The host verifies the image’s SHA-256 before caching it. Later sessions in any worktree start from the cache, offline included.</p>
${note("<strong>Registry pulls follow the guest’s network policy.</strong> The default <code>none</code> blocks them. Use <code>--network full</code>, or allow each registry host you need.")}
${h2("compose", "Run a Compose project")}
<p>The current guest kernel cannot create Compose’s default bridge network. Use host networking inside the guest and publish the ports you want to reach from your machine:</p>
${snippet(
  `services:
  api:
    build: .
    network_mode: host`,
  "compose.yaml",
)}
${block("uncontainer session exec -- docker compose up -d", "uncontainer session list")}
<p>The <code>PORTS</code> column shows which host port reaches guest port 3000 for this worktree.</p>
${h2("ci", "Use it in CI and from agents")}
<p>Without a terminal, a missing image needs explicit approval:</p>
${block("uncontainer run --distro debian:docker --yes -- docker compose version")}
<p>Profiles accept <code>"distro": "debian:docker"</code>, so a project can define a Docker profile once.</p>
${h2("cleanup", "What closing removes")}
<p><code>uncontainer session close</code> discards the session’s daemon, pulled images, containers and volumes. The prepared base image stays in <code>~/.cache/uncontainer/images</code> for other worktrees.</p>`,
};

const httpsSteps = [
  ["enable", "Enable HTTPS for your account"],
  ["linux-proxy", "On Linux, start the proxy"],
  ["run-apps", "Start each worktree’s app"],
  ["open", "Open the URLs"],
  ["restart", "Restart without changing the URL"],
  ["disable", "Remove trust"],
];
pages.https = {
  path: "/docs/guides/https/",
  label: "Local HTTPS",
  title: "Serve each worktree over HTTPS",
  lead: "Give every worktree’s dev server a stable https:// URL under uncontainer.localhost, with hot reload, trusted only by your own account.",
  body: () => {
    const heading = steps(httpsSteps);
    return `<p>You’ll need the unContainer CLI v0.4.0 or later and <code>mkcert</code> on the host. Your app runs inside the guest, so its runtime (for example Node and Vite) must be available there for Linux ARM64.</p>
${heading(0)}
<p>Run this once per account. It checks for <code>mkcert</code>, explains the trust change and asks for confirmation.</p>
${block("uncontainer https enable")}
<ul><li><strong>macOS.</strong> Install <code>mkcert</code> with <code>brew install mkcert</code>. Approve the macOS dialog with your account password. A user LaunchAgent then owns the IPv4 and IPv6 loopback sockets on port 443.</li>
<li><strong>Linux.</strong> Install <code>mkcert</code> and the NSS <code>certutil</code> tool (Debian package <code>libnss3-tools</code>). Open your browser profile at least once before enabling. The CLI installs the root in the account’s Chromium NSS databases and in existing Firefox profiles under <code>~/.mozilla/firefox</code> and <code>~/.config/mozilla/firefox</code>. Restart the browser afterwards.</li></ul>
${heading(1)}
<p>macOS needs nothing here. On Linux, keep the listener running in another terminal. It uses port 8443 unless you pick another free loopback port.</p>
${block("uncontainer https proxy", "uncontainer https proxy --port 9443")}
${heading(2)}
<p>From each worktree, start an ordinary HTTP server and name it with <code>--https NAME:GUEST_PORT</code>:</p>
${block("cd ../checkout", "uncontainer run --https checkout:5173 -- ./node_modules/.bin/vite --port 5173 --strictPort")}
${block("cd ../catalog", "uncontainer run --https catalog:5173 -- ./node_modules/.bin/vite --port 5173 --strictPort")}
<ul><li>Names use lowercase letters, digits and hyphens, up to 63 characters.</li>
<li>Omit the name (<code>--https 5173</code>) to get a stable short name derived from the worktree path.</li>
<li>A name belongs to the worktree that registered it. Using it from another worktree fails.</li>
<li><code>--https</code> works with <code>run</code>, once per command.</li></ul>
${heading(3)}
<p>The CLI prints each URL, such as <code>https://checkout.uncontainer.localhost/</code> on macOS or <code>https://catalog.uncontainer.localhost:8443/</code> on Linux.</p>
<p>The proxy speaks HTTP/2, HTTP/1.1 and WebSockets. Vite works with its default HMR client settings. Edits to regular source files in the host worktree are copied into the guest as you save, so the app’s file watcher sees them. Live updates skip symlinks, Git metadata, <code>node_modules</code> and <code>.vite</code>.</p>
${heading(4)}
<p>If the app exits, its URL answers 503. Run it again from the same worktree with the same name. It can listen on a different guest port and keep the same URL:</p>
${block("uncontainer run --https checkout:5199 -- ./node_modules/.bin/vite --port 5199 --strictPort")}
<p>Before forwarding bytes, the proxy checks each upstream connection against the registered command’s guest PID namespace. Processes the command starts belong to that instance. Other worktrees keep their own registrations and guests.</p>
${heading(5)}
${block("uncontainer https disable")}
<p>Stops the listener, deletes the HTTPS keys and removes browser trust. macOS may ask for your account password again. Until then, the account’s private CA lives under <code>~/.local/share/uncontainer/https</code> (or <code>$XDG_DATA_HOME/uncontainer/https</code>). Keep its key private.</p>`;
  },
};

pages.sessions = {
  path: "/docs/concepts/sessions/",
  label: "Runs and sessions",
  title: "Runs and sessions",
  lead: "Both start a Linux guest from a snapshot of your checkout. A run ends with its command. A session stays until you close it.",
  body: () => `${h2("snapshot", "The snapshot in /work")}
<p>At startup, unContainer copies the Git worktree root (or the current directory outside Git) into <code>/work</code>. The copy includes uncommitted, untracked and ignored files. Large directories such as <code>node_modules</code> add to startup time and guest memory.</p>
${h2("run", "Runs")}
<p><code>uncontainer run -- COMMAND</code> boots a guest, runs the command in <code>/work</code>, relays stdout, stderr and the exit code, and discards the guest. Every run sees the current state of your files.</p>
${h2("session", "Session lifecycle")}
<ul><li><strong>Open.</strong> <code>session open</code> boots a guest for the current worktree. Opening it again from the same worktree reuses the running session.</li>
<li><strong>Exec.</strong> <code>session exec -- COMMAND</code> runs in <code>/work</code>. Commands share files, processes and localhost.</li>
<li><strong>Refresh.</strong> Host edits made after startup enter the guest when you close and reopen the session. A fresh <code>run</code> always sees them, and <code>run --https</code> copies them in as you save.</li>
<li><strong>Close.</strong> <code>session close</code> discards guest state, including build outputs and Docker data.</li></ul>
${h2("sharing", "Sharing a session")}
<p>Agents working in the same worktree share its session. One agent can start a service while another runs tests against it. Coordinate before closing a shared session.</p>
${h2("resources", "CPU, memory and distro")}
${table(
  ["Setting", "Flag", "Range", "Default"],
  [
    ["vCPUs", "<code>--cpus N</code>", "1–16", "1"],
    [
      "Guest RAM",
      "<code>--memory SIZE</code>",
      "128MiB–4GiB, whole MiB",
      "Engine default",
    ],
    [
      "Distro",
      "<code>--distro NAME</code>",
      "<code>debian</code>, <code>alpine</code>, <code>debian:docker</code>",
      "<code>debian</code>",
    ],
  ],
)}
<p>Settings apply when the guest boots. Opening an existing session without them keeps its current allocation. To change them, close and reopen. Alpine uses musl and BusyBox; Debian uses glibc. Pick the one that matches your project’s Linux binaries.</p>
${h2("orphans", "Sessions without a worktree")}
<p>A session can outlive the worktree it came from. <code>session list</code> marks those entries, and prune closes them:</p>
${block("uncontainer session prune --dry-run", "uncontainer session prune")}
<p>Pruning closes sessions whose original worktree disappeared or whose path now points to a different directory. Use <code>session close ID</code> from any directory to close a single one.</p>`,
};

pages.storage = {
  path: "/docs/concepts/storage/",
  label: "Where data lives",
  title: "Where data lives",
  lead: "Guests write to an in-memory overlay on top of a read-only distro image. Only shared images and budgeted download caches touch your disk.",
  body: () => `${h2("ledger", "What goes where")}
${table(
  ["What", "Where it lives", "When it goes away"],
  [
    [
      "Checkout copied into <code>/work</code>",
      "Guest memory",
      "When the run or session ends",
    ],
    [
      "<code>node_modules</code>, <code>.venv</code>, <code>target</code>, build outputs",
      "Guest memory",
      "When the run or session ends",
    ],
    [
      "Docker images, containers and volumes",
      "Guest memory",
      "When the session closes",
    ],
    [
      "Guest distro images",
      "<code>~/.cache/uncontainer/images</code>, one per distro",
      "Kept for offline reuse",
    ],
    [
      "Local HTTPS CA and URL registry",
      "<code>~/.local/share/uncontainer/https</code>, private to your account",
      "<code>uncontainer https disable</code>",
    ],
    [
      "Named download caches",
      "<code>~/.cache/uncontainer/projects</code>, compressed",
      "At <code>cacheMaxSize</code>, or <code>cache clean</code>",
    ],
  ],
)}
<p>Both host paths follow <code>$XDG_CACHE_HOME</code> when it is set.</p>
${h2("memory", "The trade-off: memory")}
<p>Because guest writes stay in memory, the cost of a session is RAM, not disk. Set guest RAM at boot with <code>--memory</code>. <code>session list</code> shows <code>GUEST RAM</code>, the allocation, next to <code>HOST RSS</code>, the resident size of the host process including runtime overhead.</p>
${h2("budget", "Budget download caches")}
<p>Set <code>cacheMaxSize</code> in the <code>uncontainer.json</code> of the <strong>primary checkout</strong> (the project root outside Git). It covers all worktrees and guest variants of the project.</p>
${snippet(`{ "cacheMaxSize": "512MiB" }`, "uncontainer.json")}
<ul><li>Applied when a cache-enabled guest opens and whenever a snapshot is published.</li>
<li>Older snapshots are evicted first. A single snapshot larger than the budget is skipped.</li>
<li><code>0B</code> retains nothing. Without the setting, caches are unlimited.</li>
<li>Temporary archives, cache metadata and distro images fall outside the budget.</li></ul>
${h2("inspect", "Inspect and reclaim")}
${block("uncontainer cache stats --json")}
<p>Reports <code>retainedBytes</code>, <code>limitBytes</code> and the size of each snapshot. A lowered limit takes effect at the next cache-enabled boot or publication.</p>
${block("uncontainer cache clean")}
<p>Removes every saved cache of the project, from any of its worktrees. An open guest resets its cache directories before its next foreground command.</p>`,
};

pages.network = {
  path: "/docs/concepts/network/",
  label: "Network",
  title: "Network",
  lead: "Outbound access starts disabled. Inbound access is limited to the loopback ports you publish.",
  body: () => `${h2("outbound", "Outbound policies")}
${table(
  ["Policy", "Flag", "What the guest can reach"],
  [
    [
      "None",
      "<code>--network none</code> (default)",
      "Nothing outside the guest",
    ],
    [
      "Allow list",
      "<code>--allow HOST:PORT</code>, repeatable",
      "Only the listed IPv4 TCP endpoints",
    ],
    [
      "Full",
      "<code>--network full</code>",
      "Any IPv4 TCP destination and DNS through the host, including your LAN",
    ],
  ],
)}
${block("uncontainer run -- curl -fsS https://example.com")}<samp class="fail">curl: (6) Could not resolve host: example.com</samp>
${block("uncontainer session open --allow pypi.org:443 --allow files.pythonhosted.org:443")}
${h2("allow", "How allow rules work")}
<ul><li>The host resolves allowed names at boot and permits connections to those addresses and ports for the guest’s lifetime.</li>
<li>Guest DNS answers only for listed names.</li>
<li>Other services sharing an allowed IP and port are reachable at that endpoint.</li>
<li>Redirects to other hosts need their own entries.</li></ul>
<p>Opening an existing session without network options keeps its policy. To change it or refresh resolved addresses, close and reopen.</p>
${h2("inbound", "Publishing guest ports")}
${table(
  ["Form", "Host side"],
  [
    [
      "<code>--publish 3000</code>",
      "A free loopback port chosen by the OS, printed to stderr",
    ],
    ["<code>--publish 8080:3000</code>", "Fixed: <code>127.0.0.1:8080</code>"],
  ],
)}
<p><code>--forward</code> is an alias. Repeat the flag for more services. Both <code>run</code> and <code>session open</code> accept it. An assigned port lasts for the session, including when you reopen it from the same worktree. Find it in the <code>forwards</code> field of <code>session list --json</code>.</p>
${h2("https", "HTTPS URLs")}
<p>Instead of a loopback port, <code>run --https NAME:GUEST_PORT</code> serves an app at <code>https://NAME.uncontainer.localhost</code> through a per-account proxy: port 443 on macOS, 8443 by default on Linux. The URL stays the same across restarts of that worktree’s app. See <a href="/docs/guides/https/">Serve each worktree over HTTPS</a>.</p>`,
};

pages.cli = {
  path: "/docs/reference/cli/",
  label: "CLI",
  title: "CLI reference",
  lead: "Every command and flag accepted by uncontainer.",
  body: () => `${h2("run", "<code>uncontainer run</code>")}
${block("uncontainer run [BOOT FLAGS] -- COMMAND [ARGS...]")}
<p>Boots a guest with a copy of the current worktree, runs the command in <code>/work</code>, returns its exit code and discards the guest.</p>
${h2("session-open", "<code>uncontainer session open</code>")}
${block("uncontainer session open [BOOT FLAGS]")}
<p>Opens a session for the current worktree, or reuses the running one. Prints the session ID and worktree path, and published ports to stderr.</p>
${h2("boot-flags", "Boot flags")}
<p>Accepted by <code>run</code> and <code>session open</code>.</p>
${table(
  ["Flag", "Value", "Notes"],
  [
    [
      "<code>--profile</code>",
      "NAME",
      "Loads a profile from <code>uncontainer.json</code>. Explicit flags override it.",
    ],
    [
      "<code>--distro</code>",
      "<code>debian</code> · <code>alpine</code> · <code>debian:docker</code>",
      "Default <code>debian</code>.",
    ],
    ["<code>--cpus</code>", "1–16", "Default 1."],
    [
      "<code>--memory</code>",
      "128MiB–4GiB",
      "Whole MiB, for example <code>512MiB</code> or <code>1GiB</code>.",
    ],
    [
      "<code>--network</code>",
      "<code>none</code> · <code>full</code>",
      "Default <code>none</code>. Cannot be combined with <code>--allow</code>.",
    ],
    [
      "<code>--allow</code>",
      "HOST:PORT",
      "Repeatable. Replaces the profile’s network policy.",
    ],
    [
      "<code>--publish</code>, <code>--forward</code>",
      "[HOST:]GUEST",
      "Repeatable. Omit HOST for an OS-assigned port.",
    ],
    [
      "<code>--yes</code>",
      "",
      "Approves downloading the <code>debian:docker</code> image.",
    ],
    [
      "<code>--https</code>",
      "[NAME:]GUEST_PORT",
      "<code>run</code> only, once. Serves the app at <code>https://NAME.uncontainer.localhost</code> and copies host edits live. Requires <code>https enable</code>.",
    ],
  ],
)}
${h2("https", "<code>uncontainer https</code>")}
${block("uncontainer https enable", "uncontainer https disable", "uncontainer https proxy [--port PORT]")}
<p><code>enable</code> creates a private CA with <code>mkcert</code> and trusts it for your account after confirmation. On macOS it also installs a user LaunchAgent listening on port 443. <code>disable</code> stops the listener, deletes the keys and removes trust. <code>proxy</code> runs the listener in the foreground on Linux, on port 8443 by default. See <a href="/docs/guides/https/">the HTTPS guide</a>.</p>
${h2("session-exec", "<code>uncontainer session exec</code>")}
${block("uncontainer session exec -- COMMAND [ARGS...]")}
<p>Runs a command in the current worktree’s session, in <code>/work</code>.</p>
${h2("session-list", "<code>uncontainer session list</code>")}
${block("uncontainer session list [--json]")}
<p>Shows ID, branch, distro, uptime, host RSS, guest RAM, vCPUs, network policy, published ports and worktree. See <a href="/docs/reference/json/#session-list">JSON output</a>.</p>
${h2("session-close", "<code>uncontainer session close</code>")}
${block("uncontainer session close [ID]")}
<p>Closes the current worktree’s session, or the given ID from any directory.</p>
${h2("session-prune", "<code>uncontainer session prune</code>")}
${block("uncontainer session prune [--dry-run]")}
<p>Closes sessions whose worktree was removed or replaced. <code>--dry-run</code> lists them without closing.</p>
${h2("profile-list", "<code>uncontainer profile list</code>")}
${block("uncontainer profile list --json")}
<p>Reads <code>uncontainer.json</code> without starting a guest.</p>
${h2("cache", "<code>uncontainer cache</code>")}
${block("uncontainer cache stats [--json]", "uncontainer cache clean")}
<p><code>stats</code> reports retained bytes, the limit and each snapshot. <code>clean</code> removes all saved caches of the project.</p>
${h2("update", "<code>uncontainer update</code>")}
${block("uncontainer update [--check] [--yes]", "uncontainer update cli [--to TAG] [--check] [--yes]", "uncontainer update image DISTRO [--to vN] [--check] [--yes]")}
<p>Updates the CLI and cached guest images from the release registry. <code>--check</code> prints the download plan without applying it. <code>--yes</code> applies without prompting and is required without a terminal. <code>DISTRO</code> is <code>debian</code>, <code>alpine</code> or <code>debian:docker</code>; <code>--to vN</code> applies to <code>debian:docker</code> only. See <a href="/docs/update/">Update</a>.</p>
${h2("version-help", "<code>--version</code> and <code>--help</code>")}
${block("uncontainer --version", "uncontainer session --help")}
<p><code>--version</code> prints the release tag. <code>--help</code> or <code>-h</code> works at every command level and lists its options and examples.</p>`,
};

pages.config = {
  path: "/docs/reference/config/",
  label: "uncontainer.json",
  title: "uncontainer.json",
  lead: "Optional project configuration at the Git worktree root, or the current directory outside Git.",
  body: () => `${h2("example", "Example")}
${snippet(
  `{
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
}`,
  "uncontainer.json",
)}
${h2("top-level", "Top-level keys")}
${table(
  ["Key", "Type", "Description"],
  [
    [
      "<code>cacheMaxSize</code>",
      "Size string",
      "Budget for retained cache snapshots, read from the primary checkout. Units: <code>B</code>, <code>KiB</code>, <code>MiB</code>, <code>GiB</code>.",
    ],
    [
      "<code>profiles</code>",
      "Object",
      "Named boot settings, selected with <code>--profile NAME</code>.",
    ],
  ],
)}
${h2("profile-keys", "Profile keys")}
${table(
  ["Key", "Type", "Default", "Notes"],
  [
    [
      "<code>distro</code>",
      "String",
      "<code>debian</code>",
      "<code>debian</code>, <code>alpine</code> or <code>debian:docker</code>.",
    ],
    ["<code>cpus</code>", "Integer", "1", "1–16."],
    [
      "<code>memory</code>",
      "Size string",
      "Engine default",
      "128MiB–4GiB, whole MiB.",
    ],
    [
      "<code>network</code>",
      "String",
      "<code>none</code>",
      "<code>none</code> or <code>full</code>. Not with <code>allow</code>.",
    ],
    [
      "<code>allow</code>",
      "Array of HOST:PORT",
      "",
      "Non-empty. Not with <code>network</code>.",
    ],
    [
      "<code>caches</code>",
      "Array of names",
      "",
      "Directories under <code>/home/user/.cache</code>. Lowercase letters, digits, <code>-</code> and <code>_</code>.",
    ],
  ],
)}
<p>Unknown keys are rejected. A profile is only loaded when you pass <code>--profile</code>. Explicit distro, CPU, memory and network flags override profile settings, and a network flag replaces the whole policy. Edits apply to guests booted afterwards.</p>`,
};

pages.json = {
  path: "/docs/reference/json/",
  label: "JSON output",
  title: "JSON output",
  lead: "Stable fields for scripts and agents. Each command prints a JSON array or object to stdout.",
  body: () => `${h2("session-list", "<code>session list --json</code>")}
<p>An array of sessions sorted by worktree, or <code>[]</code>.</p>
${table(
  ["Field", "Type", "Description"],
  [
    ["<code>id</code>", "string", "Session ID for <code>session close</code>."],
    ["<code>branch</code>", "string · null", "Branch at startup."],
    ["<code>worktree</code>", "string", "Absolute path of the worktree."],
    [
      "<code>worktreeState</code>",
      "string",
      "<code>present</code>, <code>worktree removed</code>, <code>path replaced</code> or <code>path unavailable</code>.",
    ],
    ["<code>distro</code>", "string", "Effective distro."],
    ["<code>profile</code>", "string · null", "Profile used to open it."],
    ["<code>caches</code>", "string[]", "Named caches. Omitted when none."],
    ["<code>cpus</code>", "number", "vCPUs."],
    ["<code>memoryMiB</code>", "number · null", "Guest RAM allocation."],
    [
      "<code>rssBytes</code>",
      "number · null",
      "Resident size of the host process.",
    ],
    ["<code>uptimeSeconds</code>", "number · null", "Time since boot."],
    [
      "<code>network</code>",
      "object",
      "<code>{ mode, allow: [{ host, port }] }</code>, mode <code>none</code>, <code>full</code> or <code>allow</code>.",
    ],
    [
      "<code>forwards</code>",
      "object[]",
      "Published ports as <code>{ host, guest }</code>.",
    ],
  ],
)}
${h2("profile-list", "<code>profile list --json</code>")}
<p>An array sorted by name with <code>name</code>, <code>distro</code>, <code>cpus</code>, <code>network</code>, and <code>memoryMiB</code> and <code>caches</code> when configured. Returns <code>[]</code> without a configuration.</p>
${h2("cache-stats", "<code>cache stats --json</code>")}
${table(
  ["Field", "Type", "Description"],
  [
    [
      "<code>retainedBytes</code>",
      "number",
      "Total size of retained snapshots.",
    ],
    [
      "<code>limitBytes</code>",
      "number · null",
      "<code>cacheMaxSize</code> in bytes, or <code>null</code> when unlimited.",
    ],
    [
      "<code>snapshots</code>",
      "object[]",
      "<code>{ name, distro, bytes }</code> per snapshot.",
    ],
  ],
)}`,
};

const sections = [
  ["Get started", ["overview", "install", "update"]],
  ["Guides", ["worktrees", "agents", "caches", "docker", "https"]],
  ["Concepts", ["sessions", "storage", "network"]],
  ["Reference", ["cli", "config", "json"]],
];
const order = sections.flatMap(([, ids]) => ids);

function sidebar(current) {
  return sections
    .map(
      ([title, ids]) =>
        `<div class="docs-group"><strong>${title}</strong>${ids
          .map(
            (id) =>
              `<a href="${pages[id].path}"${id === current ? ' aria-current="page"' : ""}>${pages[id].label}</a>`,
          )
          .join("")}</div>`,
    )
    .join("");
}

function onThisPage(body) {
  const items = [...body.matchAll(/<h2 id="([^"]+)"[^>]*>(.*?)<\/h2>/g)];
  if (items.length < 2) return "";
  return `<nav class="docs-toc" aria-label="On this page"><strong>On this page</strong><ol>${items
    .map(([, id, title]) => `<li><a href="#${id}">${title}</a></li>`)
    .join("")}</ol></nav>`;
}

function render(id) {
  const page = pages[id];
  const body = page.body();
  const index = order.indexOf(id);
  const prev = pages[order[index - 1]];
  const next = pages[order[index + 1]];
  const section = sections.find(([, ids]) => ids.includes(id))[0];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#141516"><title>${page.title} · unContainer Docs</title>${meta({ title: `${page.title} · unContainer Docs`, description: page.lead, path: page.path, type: "article" })}
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><script defer src="/copy.js"></script></head>
<body class="docs"><a class="skip" href="#main">Skip to content</a><header><div class="bar">${brand()}<nav aria-label="Main"><a href="/docs/"${id === "overview" ? ' aria-current="page"' : ""}>Docs</a><a href="${github}">GitHub ↗</a><a class="nav-cta" href="/docs/install/">Install</a></nav></div></header>
<div class="docs-layout"><aside class="docs-sidebar"><details class="docs-menu" open><summary>Documentation</summary><nav aria-label="Documentation">${sidebar(id)}</nav></details><script>if (matchMedia("(max-width: 760px)").matches) document.querySelector(".docs-menu").open = false;</script></aside>
<main class="guide" id="main"><article><p class="eyebrow">${section}</p><h1>${page.title}</h1><p class="lead">${page.lead}</p>${body}
<nav class="docs-end" aria-label="Pagination">${prev ? `<a href="${prev.path}">← Previous<strong>${prev.label}</strong></a>` : "<span></span>"}${next ? `<a class="next" href="${next.path}">Next →<strong>${next.label}</strong></a>` : ""}</nav>
<span class="sr" role="status" id="copy-status"></span></article></main>${onThisPage(body)}</div></body></html>`;
}

export function docsPages() {
  return order.map((id) => ({ path: pages[id].path, html: render(id) }));
}

// https://llmstxt.org: an index of the docs for language models, built from the same page registry.
export function llmsTxt(origin) {
  const plain = (html) =>
    html
      .replace(/<[^>]+>/g, "")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
  const raw = "https://raw.githubusercontent.com/iddar/uncontainer/main";
  const groups = sections
    .map(
      ([title, ids]) =>
        `## ${title}\n\n${ids.map((id) => `- [${plain(pages[id].title)}](${origin}${pages[id].path}): ${plain(pages[id].lead)}`).join("\n")}`,
    )
    .join("\n\n");
  return `# unContainer

> unContainer gives each Git worktree its own disposable Linux guest, running the Linux kernel in WebAssembly inside an ordinary host process. Guest writes (checkouts, dependencies, build outputs, Docker state) live in guest memory and are discarded when the run or session ends; only shared distro images and budgeted download caches are kept on the host disk.

- CLI: \`uncontainer\`. Hosts: macOS ARM64 and Linux ARM64 with glibc. Guests: Debian (default), Alpine or Debian with Docker, all ARM64.
- \`uncontainer run -- COMMAND\` runs one command in a fresh copy of the checkout and returns its exit code.
- \`uncontainer session open\` keeps a guest per worktree; \`session exec\` runs commands in it; \`session close\` discards it.
- Outbound network is off by default (\`--network none\`); allow specific endpoints with \`--allow HOST:PORT\`. Publish guest ports with \`--publish 3000\`.
- Local HTTPS: run \`uncontainer https enable\` once, then \`uncontainer run --https NAME:PORT -- COMMAND\` serves the app at https://NAME.uncontainer.localhost/ with live source sync.
- Install: \`curl -fsSL ${origin}/install | sh\`. Agent skill: \`npx skills add iddar/uncontainer\`.

${groups}

## Optional

- [Agent skill (SKILL.md)](${raw}/.agents/skills/uncontainer/SKILL.md): Instructions that teach Codex and Claude Code when to use runs and sessions.
- [README](${raw}/README.md): Full project README in Markdown.
- [Changelog](${raw}/CHANGELOG.md): Release history.
`;
}
