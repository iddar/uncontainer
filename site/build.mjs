import { cp, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { architecture, brand, command, mapping } from "./components.mjs";

import { agentGuide, worktreeGuide } from "./docs.mjs";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const github = "https://github.com/iddar/uncontainer";
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#141516"><title>unContainer — Linux in WebAssembly</title>
<meta name="description" content="Run a CI check in a fresh Linux environment or keep a Linux session for each Git worktree.">
<link rel="icon" type="image/svg+xml" sizes="any" href="/favicon.svg">
<link rel="stylesheet" href="/style.css"><script defer src="/copy.js"></script></head><body>
<a class="skip" href="#main">Skip to content</a>
<header><div class="bar">${brand()}
<nav aria-label="Main"><a href="/docs/">Docs</a><a href="#architecture">Architecture</a><a href="#agents">Agent coordination</a><a href="#skills">Agent skill</a><a href="#install">Install ↓</a></nav></div></header>
<main id="main"><section class="hero"><div><h1>Run Linux<br> in <em>WebAssembly.</em></h1>
<p class="lead">Run a CI check in a fresh Linux environment, or keep a Linux session for each Git worktree.</p>
<div class="actions"><a class="primary" href="#install">Install unContainer ↓</a><a href="${github}">View on GitHub ↗</a></div>
<p class="platform">macOS ARM64 / Linux ARM64 with glibc</p></div>${architecture()}</section>
<section id="worktrees"><h2>Start with one worktree.</h2><div class="workflows"><article><h3>Run a single check</h3><p>Run this from your checkout. Linux checks the shell script in a fresh copy of the project, then exits. Your terminal gets the exit code.</p>
${command("uncontainer run -- sh -n ./install.sh")}</article>
<article><h3>Keep a build for the next command</h3><p>Open a session when one command needs what the previous one produced. Files and processes stay available until you close it.</p>
${command("uncontainer session open")}
${command("uncontainer session exec -- sh -c 'echo ready > build-status'")}
${command("uncontainer session exec -- cat build-status")}<samp>ready</samp>
</article></div></section>
<section id="resources" class="split"><div><h2>Inside that session.</h2>
<p>Your checkout arrives in <code>/work</code> as a snapshot. If a build needs to fetch a dependency, you choose which destination it can reach.</p>
<p>Size the guest with <code>--cpus</code> and <code>--memory</code>. Save recurring settings and package caches in <code>uncontainer.json</code> profiles.</p></div>
<div class="map"><div class="map-head"><span>Host</span><span>Guest Linux</span></div>
${mapping("Files at startup", "./repo-api", "/work", "Edits you make on the host after startup enter the guest when you close and reopen the session.")}
${mapping("Dependency downloads", "Outbound proxy", "TCP client", "Outbound access starts disabled. Allow a package registry at startup with <code>--allow pypi.org:443</code>.", true)}
</div></section>
<section id="agents" class="split"><div><h2>When a second agent joins.</h2>
<h3>Hand off the same checkout</h3><p>One agent starts the API. A reviewer opens the session from the same worktree and runs integration tests against that running service. Both see the same files, processes and localhost. Close the session once both are done.</p>
<h3>Compare two branches</h3><p>Put the reviewer’s branch in a second worktree and it gets its own Linux session. Both copies of the API can listen on port 3000. To reach them from the host, publish that port when opening each session.</p></div>
<div class="map"><h3>Reach both APIs from the host</h3>${command("uncontainer session open --publish 3000", true)}
<p>The host OS picks a free loopback port for each session. Here’s one possible pair.</p>
<div class="map-head"><span>Host endpoint</span><span>Guest service</span></div>
${mapping("Agent A · feat/api", "127.0.0.1:49152", "Linux A :3000", "")}
${mapping("Agent B · fix/login", "127.0.0.1:49153", "Linux B :3000", "")}
<h3>Find your branch’s endpoint</h3>${command("uncontainer session list --json", true)}
<p>Match the worktree path and read <code>forwards</code>. The port lasts for that session. If a client requires a known port, request it explicitly with <code>--publish 8080:3000</code>.</p></div></section>
<section id="install" class="split"><div><h2>Install unContainer.</h2><p>From a terminal on macOS ARM64 or Linux ARM64 with glibc. The installer verifies the archive checksum.</p></div>
<div class="install-steps"><h3>Install the CLI</h3>${command("curl -fsSL https://uncontainer.dev/install | sh", true)}<h3>Run your first Linux command</h3>${command("uncontainer run -- uname -m", true)}<samp>aarch64</samp><span role="status" class="sr" id="copy-status"></span></div></section>
<section id="skills" class="split"><div><h2>Use unContainer with your coding agent.</h2>
<p>The unContainer skill teaches Codex and Claude Code when to run a fresh check and when to keep a session open so the next command can use a build artifact or a running service.</p></div>
<div class="install-steps"><h3>Add the agent skill</h3><p>With the CLI installed, run this from your project root.</p>
${command("npx skills add iddar/uncontainer", true)}
<h3>Try asking your agent</h3><p>“Build this checkout in Linux. Then run the tests in the same session using the artifact you just built.”</p>
<p><a href="${github}/blob/main/.agents/skills/uncontainer/SKILL.md">Read the skill on GitHub ↗</a></p><p><a href="/docs/agents/">Tutorial: compare two agent previews →</a></p></div></section></main>
<footer><div class="bar">${brand()}<nav aria-label="Footer"><a href="/releases">Releases ↗</a><a href="${github}">Source ↗</a></nav></div></footer></body></html>`;
await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
await writeFile("dist/index.html", html);
await mkdir("dist/docs", { recursive: true });
await writeFile("dist/docs/index.html", worktreeGuide());
await writeFile("dist/docs/agents/index.html", agentGuide());
