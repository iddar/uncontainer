import { architecture, brand, command, fleet, meta } from "./components.mjs";

const github = "https://github.com/iddar/uncontainer";

const pains = [
  [
    "Two branches want port 3000.",
    "The second dev server fails to start, or quietly serves the wrong branch to the agent reviewing it.",
  ],
  [
    "Every worktree installs everything again.",
    "<code>node_modules</code>, <code>.venv</code> and <code>target</code> get copied into each checkout and stay there after the branch is merged.",
  ],
  [
    "Container state outlives the task.",
    "Images, volumes and build cache pile up in the VM disk until somebody remembers to prune.",
  ],
  [
    "The agent can reach what your laptop reaches.",
    "An install script or a confused agent can call production APIs, your LAN or any host on the internet.",
  ],
];

const ledger = [
  [
    "Checkout copied into <code>/work</code>",
    "Guest memory",
    "When the session closes",
  ],
  [
    "<code>node_modules</code>, <code>.venv</code>, <code>target</code>, build outputs",
    "Guest memory",
    "When the session closes",
  ],
  [
    "Docker images, containers and volumes in a <code>debian:docker</code> guest",
    "Guest memory",
    "When the session closes",
  ],
  [
    "Guest distro images",
    "Host cache|One copy per distro, shared by every worktree",
    "Kept for offline reuse",
  ],
  [
    "Package downloads in named caches",
    "Host cache|One compressed snapshot per cache, repo and distro",
    "Oldest first at <code>cacheMaxSize</code>, or <code>cache clean</code>",
  ],
];

const workloads = [
  {
    title: "A one-off check",
    body: "Run the test script in a fresh copy of the checkout, including uncommitted files. Your terminal gets the output and the exit code, and the guest is gone.",
    commands: ["uncontainer run -- sh ./tests/run.sh"],
  },
  {
    title: "Dependencies once, offline after",
    body: "One worktree downloads from PyPI. The next one installs from the shared cache with the network off. Each keeps its own <code>.venv</code>.",
    commands: [
      "uncontainer run --profile deps -- uv sync --locked",
      "uncontainer run --profile test -- uv sync --locked --offline",
    ],
  },
  {
    title: "A Compose stack per branch",
    body: "Each session gets its own Docker daemon, images and volumes. Close it and they are gone. The base image stays cached for the next worktree.",
    commands: [
      "uncontainer session open --distro debian:docker --network full --publish 3000",
      "uncontainer session exec -- docker compose up -d",
    ],
  },
];

function pain([title, body], index) {
  return `<li><span class="pain-index">0${index + 1}</span><h3>${title}</h3><p>${body}</p></li>`;
}

function ledgerRow([what, where, until]) {
  const [place, detail] = where.split("|");
  const kind = place === "Guest memory" ? "ram" : "disk";
  return `<tr><th scope="row">${what}</th><td><span class="where ${kind}">${place}</span>${detail ? `<small>${detail}</small>` : ""}</td><td>${until}</td></tr>`;
}

function workload({ title, body, commands }) {
  return `<article><h3>${title}</h3><p>${body}</p>${commands.map((c) => command(c, true)).join("")}</article>`;
}

export function home() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#141516"><title>unContainer — An isolated Linux for every agent</title>
${meta({ title: "unContainer — An isolated Linux for every agent", description: "Give each Git worktree its own disposable Linux session. Builds, dependencies and Docker state live in guest memory, so parallel agents don't fill your disk.", path: "/" })}
<link rel="icon" type="image/svg+xml" sizes="any" href="/favicon.svg">
<link rel="stylesheet" href="/style.css"><script defer src="/copy.js"></script></head><body>
<a class="skip" href="#main">Skip to content</a>
<header><div class="bar">${brand()}
<nav aria-label="Main"><a href="#disk">Disk</a><a href="#parallel">Parallel agents</a><a href="#https">HTTPS</a><a href="#isolation">Isolation</a><a href="/docs/">Docs</a><a class="nav-cta" href="#install">Install</a></nav></div></header>
<main id="main">

<section class="hero"><div>
<p class="eyebrow">For developers running coding agents in parallel</p>
<h1>A Linux for every agent.<br><em>Your disk stays flat.</em></h1>
<p class="lead">unContainer gives each Git worktree its own disposable Linux session. Builds, dependencies and Docker state live in guest memory and disappear when the session closes.</p>
<div class="actions"><a class="primary" href="#install">Install unContainer ↓</a><a href="/docs/">Read the docs →</a></div>
<p class="platform"><a href="${github}/releases/tag/v0.5.1">v0.5.1 release notes ↗</a> · Linux 7.3.8 · macOS ARM64 / Linux ARM64</p></div>
${fleet()}</section>

<section id="problem"><div class="section-head"><p class="eyebrow">The problem</p>
<h2>One laptop was set up for one branch at a time.</h2>
<p>Put four agents on four worktrees and the shared machine starts leaking between them.</p></div>
<ol class="pains">${pains.map(pain).join("")}</ol></section>

<section id="disk"><div class="section-head"><p class="eyebrow">Disk</p>
<h2>Know where every byte goes.</h2>
<p>A guest writes to an overlay held in memory, not to your disk. What unContainer does keep on the host is shared across worktrees and has a budget you set.</p></div>
<div class="table-wrap"><table class="ledger"><thead><tr><th scope="col">What</th><th scope="col">Where it lives</th><th scope="col">When it goes away</th></tr></thead>
<tbody>${ledger.map(ledgerRow).join("")}</tbody></table></div>
<h3>How project caches are saved and restored</h3>
<p>The host streams each new snapshot through zstd as it saves. Debian and updated Alpine guests decompress it as they restore. For older images without zstd, the host decompresses the stream and the guest unpacks it.</p>
<p>Existing <code>.tar.gz</code> snapshots still open and switch to zstd on the next successful save. <a href="/docs/guides/caches/">Set up a shared cache →</a></p>
<div class="split disk-controls"><div><h3>Set a ceiling once</h3>
<p>Put <code>cacheMaxSize</code> in <code>uncontainer.json</code> at the primary checkout. It covers every worktree and distro of the project. When a new snapshot would pass the limit, the oldest ones go first.</p>
<pre class="config"><code>{
  <span>"cacheMaxSize"</span>: "512MiB",
  <span>"profiles"</span>: { … }
}</code></pre></div>
<div class="install-steps"><h3>See what is retained</h3>${command("uncontainer cache stats --json", true)}
<h3>Reclaim the project's downloads</h3>${command("uncontainer cache clean", true)}
<h3>Close sessions whose worktree is gone</h3>${command("uncontainer session prune --dry-run", true)}</div></div>
<p class="tradeoff"><strong>The trade-off:</strong> the cost moves to RAM. Each guest gets 128 MiB to 4 GiB, set with <code>--memory</code>. <code>session list</code> shows guest RAM and the host process’s resident size side by side. <a href="/docs/concepts/storage/">Where data lives →</a></p></section>

<section id="parallel" class="split"><div><p class="eyebrow">Parallel agents</p>
<h2>Every branch can listen on :3000.</h2>
<p>Each worktree gets its own session: its own files, processes and localhost. Publish the guest port and the host picks a free loopback port for each one.</p>
<p>Agents sharing a worktree share its session, so one can start the API while another runs integration tests against it.</p>
<p><a href="/docs/guides/agents/">Tutorial: compare two agent previews →</a></p></div>
<div class="terminal" role="img" aria-label="Three sessions from three worktrees, each with guest port 3000 published on a different host port">
<div class="terminal-bar"><span></span><span></span><span></span></div>
<p class="terminal-path">~/app-api</p>${command("uncontainer session open --cpus 2 --publish 3000")}<samp>127.0.0.1:57155 -> guest:3000</samp>
<p class="terminal-path">~/app-login</p>${command("uncontainer session open --cpus 2 --memory 1GiB --publish 3000")}<samp>127.0.0.1:57161 -> guest:3000</samp>
${command("uncontainer session list")}
<pre class="session-table">BRANCH     DISTRO  HOST RSS  GUEST RAM  vCPU  NETWORK  PORTS
feat/api   debian  203 MiB   2048 MiB   2     none     57155→3000
fix/login  debian  255 MiB   1024 MiB   2     none     57161→3000</pre>
<p class="terminal-note">Real output, trimmed to fit. Agents read the same fields with <code>session list --json</code>.</p></div></section>

<section id="https" class="split"><div><p class="eyebrow">Local HTTPS · new in v0.4.0</p>
<h2>A real <em>https://</em> URL for every branch.</h2>
<p>Start a dev server with <code>--https</code> and its worktree gets its own name under <code>uncontainer.localhost</code>, signed by a local CA that only your account trusts.</p>
<p>The URL survives restarts, even on a different guest port. While the app is down it answers 503 instead of reaching another branch.</p>
<p>Source edits on the host are copied into the guest as you save, so Vite’s watcher sees them and hot updates arrive over WebSockets. HTTP/2 and HTTP/1.1 both work.</p>
<p><a href="/docs/guides/https/">Guide: local HTTPS per worktree →</a></p></div>
<div class="terminal" role="img" aria-label="Two worktrees served at their own HTTPS URLs">
<div class="terminal-bar"><span></span><span></span><span></span></div>
<p class="terminal-path">once per account</p>${command("uncontainer https enable")}
<p class="terminal-path">~/checkout</p>${command("uncontainer run --https checkout:5173 -- ./node_modules/.bin/vite --port 5173 --strictPort")}<samp>https://checkout.uncontainer.localhost/</samp>
<p class="terminal-path">~/catalog</p>${command("uncontainer run --https catalog:5173 -- ./node_modules/.bin/vite --port 5173 --strictPort")}<samp>https://catalog.uncontainer.localhost/</samp>
<p class="terminal-note">macOS serves on port 443 through a user launch agent. On Linux, keep <code>uncontainer https proxy</code> running and the URLs end in <code>:8443</code>.</p></div></section>

<section id="isolation" class="split"><div><p class="eyebrow">Isolation</p>
<h2>Offline until you say otherwise.</h2>
<p>New guests start with no outbound network. Allow exactly the registries a build needs, and nothing else answers. Guest DNS resolves only the names you listed.</p>
<p>The guest sees a snapshot of your checkout in <code>/work</code>, not your home directory, your SSH keys or your other projects.</p>
<p><a href="/docs/concepts/network/">Network policies →</a></p></div>
<div class="install-steps"><h3>Default: nothing goes out</h3>${command("uncontainer run -- curl -fsS https://example.com")}<samp class="fail">curl: (6) Could not resolve host: example.com</samp>
<h3>Allow one registry</h3>${command("uncontainer session open --allow pypi.org:443 --allow files.pythonhosted.org:443", true)}
<h3>Or opt in to everything</h3>${command("uncontainer run --network full -- curl -fsS https://example.com", true)}</div></section>

<section id="workloads"><div class="section-head"><p class="eyebrow">Workloads</p>
<h2>Real builds, not just shell scripts.</h2>
<p>Pick Debian, Alpine or Debian with Docker, size it with <code>--cpus</code> and <code>--memory</code>, and save the settings as profiles in <code>uncontainer.json</code>.</p></div>
<div class="workflows three">${workloads.map(workload).join("")}</div>
<p class="footnote">Guests start from a plain distro image. Tools like <code>uv</code>, Node or Cargo need to be available in the guest. <a href="/docs/guides/caches/">Share downloads across worktrees →</a> · <a href="/docs/guides/docker/">Docker and Compose →</a></p></section>

<section id="how" class="split"><div><p class="eyebrow">How it works</p>
<h2>A Linux kernel in an ordinary process.</h2>
<p>unContainer runs the real Linux kernel compiled to WebAssembly through <a href="https://github.com/pithings/unkernel/releases/tag/v0.3.0-261208-e33fa0c">unkernel 0.3.0-261208-e33fa0c</a>. Each session runs as a process on your host. Choose Debian 13.7, Alpine 3.24.4 or Debian with Docker Engine and Compose.</p>
<p>The distro image is mounted read-only under an in-memory overlay. That is why a guest can install, build and run Docker without growing your disk.</p></div>
${architecture()}</section>

<section id="skills" class="split"><div><p class="eyebrow">Agent skill</p>
<h2>Your agent knows when to use it.</h2>
<p>The unContainer skill teaches Codex and Claude Code when a fresh check is enough, when to keep a session open for a build or a running service, how to serve a dev app at a local HTTPS URL, and to close what it opened.</p>
<p><a href="${github}/blob/main/.agents/skills/uncontainer/SKILL.md">Read the skill on GitHub ↗</a></p></div>
<div class="install-steps"><h3>Add the skill from your project root</h3>${command("npx skills add iddar/uncontainer", true)}
<h3>Then ask</h3><blockquote>“Build this checkout in Linux, then run the tests in the same session using that build.”</blockquote>
<blockquote>“Start the API on port 3000 in this worktree and tell me which host port to open.”</blockquote>
<blockquote>“Serve this branch’s Vite app over HTTPS as checkout and give me the URL.”</blockquote></div></section>

<section id="install" class="split"><div><p class="eyebrow">Install</p><h2>One command. No daemon.</h2>
<p>The installer verifies the archive checksum and puts <code>uncontainer</code> in <code>~/.local/bin</code>. The first run downloads the guest image once. Later, <code>uncontainer update</code> upgrades the CLI and the images you use, after checking each download against the <a href="https://registry.uncontainer.dev/">release registry</a>, which lists every release and image with its checksum.</p>
<p class="limits">Runs on macOS ARM64 and Linux ARM64 with glibc. Guests are ARM64. Host edits reach an open session when you close and reopen it, and stream live into <code>run --https</code>. Local HTTPS needs <code>mkcert</code>.</p></div>
<div class="install-steps"><h3>Install the CLI</h3>${command("curl -fsSL https://uncontainer.dev/install | sh", true)}<h3>Run your first Linux command</h3>${command("uncontainer run -- uname -m", true)}<samp>aarch64</samp><h3>Stay current</h3>${command("uncontainer update --check", true)}<span role="status" class="sr" id="copy-status"></span></div></section>
</main>
<footer><div class="bar">${brand()}<nav aria-label="Footer"><a href="/docs/">Docs</a><a href="/releases">Releases ↗</a><a href="https://registry.uncontainer.dev/">Registry ↗</a><a href="${github}">Source ↗</a></nav></div></footer></body></html>`;
}
