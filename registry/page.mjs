// Renders the registry landing page from the JSON that registry/build.py wrote.
// Run after build.py: node registry/page.mjs
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

const dist = new URL("./dist/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, dist), "utf8"));

const host = "https://registry.uncontainer.dev";
const site = "https://uncontainer.dev";
const repo = "https://github.com/iddar/uncontainer";
const unkernelRepo = "https://github.com/pithings/unkernel";

const index = read("v1/index.json");
const stable = read("v1/cli/stable.json");
const releases = Object.values(index.cli.releases).map((path) =>
  read(path.slice(1)),
);
const docker = read("v1/images/debian-docker.json");
const images = Object.values(index.images).flatMap((path) =>
  read(path.slice(1)),
);
const targets = Object.keys(stable.targets);

const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const mib = (bytes) => (bytes / 2 ** 20).toFixed(1) + " MiB";
const short = (k) => k.replace(/^(\d+\.\d+\.\d+-\d+)-.*/, "$1");
const copy = (text) =>
  `<span class="copy"><code>${esc(text)}</code><button type="button" data-copy>Copy</button></span>`;
const command = (text) =>
  `<div class="command"><span aria-hidden="true">$</span>${copy(text)}</div>`;
const hash = (sha) => `<span class="hash" title="${sha}">${copy(sha)}</span>`;
const notes = (tag) => `${repo}/releases/tag/${tag}`;

// Group CLI releases by the unKernel they boot, newest kernel first.
const kernels = [];
for (const release of releases) {
  let group = kernels.find((k) => k.version === release.unkernelVersion);
  if (!group)
    kernels.push(
      (group = { version: release.unkernelVersion, cli: [], docker: [] }),
    );
  group.cli.push(release.version);
}
for (const image of docker)
  kernels
    .find((k) => k.version === image.unkernelVersion)
    ?.docker.push("v" + image.version);

const previous = releases.find((r) => r.version !== stable.version)?.version;

const updates = [
  ["uncontainer --version", "See which release you have installed."],
  [
    "uncontainer update --check",
    "List what would download and how big it is. Nothing is installed.",
  ],
  [
    "uncontainer update --yes",
    "Update the CLI and every guest image you already have cached, without prompting.",
  ],
  previous && [
    `uncontainer update cli --to ${previous}`,
    "Pin or roll back to any published release.",
  ],
  [
    "uncontainer update image debian:docker --to v" + docker[0].version,
    "Pick a debian:docker revision built for your unKernel.",
  ],
].filter(Boolean);

const endpoints = [
  ["/v1/index.json", "Schema version and links to every document below."],
  ["/v1/cli/stable.json", `The latest stable CLI, now ${stable.version}.`],
  [
    "/v1/cli/{tag}.json",
    "One CLI release: unKernel version, plus URL, size and SHA-256 per platform.",
  ],
  ...Object.entries(index.images).map(([name, path]) => [
    path,
    `Versions, compatibility, downloads and checksums for ${name}.`,
  ]),
];

const title = "unContainer registry: releases, images and checksums";
const description = `Release metadata for the unContainer CLI and guest images. Stable is ${stable.version}. Every download comes from GitHub Releases and is checked by size and SHA-256.`;

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${host}/">
<meta property="og:type" content="website"><meta property="og:site_name" content="unContainer">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${host}/"><meta property="og:image" content="${site}/og.png">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${site}/og.png">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/json" href="/v1/index.json">
<style>${css()}</style></head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="wrap"><a class="brand" href="${site}/"><img src="/favicon.svg" width="26" height="26" alt="">unContainer</a><span class="crumb">/ registry</span>
<nav aria-label="Registry"><a href="#update">Update</a><a href="#releases">Releases</a><a href="#compatibility">Compatibility</a><a href="#verify">Verification</a><a href="#api">API</a><a href="${site}/docs/">Docs</a></nav></header>
<main id="main">
<section class="wrap hero">
<div><p class="eyebrow">Release registry</p>
<h1>Every release, every image, <em>every checksum.</em></h1>
<p class="lede">This is where <code>uncontainer update</code> looks for new versions. It holds metadata only. Archives and images download from GitHub Releases, and the CLI checks each one before installing it.</p>
${command("uncontainer update --check")}</div>
<aside class="stable" aria-labelledby="stable-title">
<div class="stable-head"><p id="stable-title"><span class="badge">Stable</span> <a href="${notes(stable.version)}">${esc(stable.version)}</a></p><p>${esc(stable.published)}</p></div>
<p class="kernel">unKernel <code>${esc(stable.unkernelVersion)}</code></p>
<ul class="targets">${targets
  .map((t) => {
    const a = stable.targets[t];
    return `<li><a href="${esc(a.url)}">${t}</a><span>${mib(a.size)}</span>${hash(a.sha256)}</li>`;
  })
  .join("")}</ul>
<p class="fine">macOS and Linux, ARM64. SHA-256 of each <code>.tar.gz</code>.</p>
</aside>
</section>

<section class="wrap" id="update" aria-labelledby="update-title">
<p class="eyebrow">Update</p><h2 id="update-title">One command, with a preview first.</h2>
<div class="commands">${updates
  .map(([cmd, text]) => `<div>${command(cmd)}<p>${text}</p></div>`)
  .join("")}</div>
<p class="note">Updating the CLI replaces the installed standalone binary. A source checkout run through <code>bun</code> previews the plan but can’t replace itself.</p>
</section>

<section class="wrap" id="releases" aria-labelledby="releases-title">
<p class="eyebrow">CLI releases</p><h2 id="releases-title">${releases.length} releases, newest first.</h2>
<div class="scroll"><table><thead><tr><th scope="col">Version</th><th scope="col">Published</th><th scope="col">unKernel</th>${targets
  .map((t) => `<th scope="col" class="num">${t}</th>`)
  .join("")}<th scope="col">Metadata</th></tr></thead><tbody>${releases
  .map(
    (r) =>
      `<tr><th scope="row"><a href="${notes(r.version)}">${r.version}</a>${r.version === stable.version ? ' <span class="badge">Stable</span>' : ""}</th><td>${r.published}</td><td><code>${esc(short(r.unkernelVersion))}</code></td>${targets
        .map(
          (t) =>
            `<td class="num">${r.targets[t] ? `<a href="${esc(r.targets[t].url)}">${mib(r.targets[t].size)}</a>` : "—"}</td>`,
        )
        .join("")}<td><a href="/v1/cli/${r.version}.json">JSON</a></td></tr>`,
  )
  .join("")}</tbody></table></div>
</section>

<section class="wrap" id="images" aria-labelledby="images-title">
<p class="eyebrow">Guest images</p><h2 id="images-title">Debian, Alpine and Debian with Docker.</h2>
<div class="scroll"><table><thead><tr><th scope="col">Image</th><th scope="col">Version</th><th scope="col">Asset created (UTC)</th><th scope="col">unKernel</th><th scope="col" class="num">Download</th><th scope="col">SHA-256</th></tr></thead><tbody>${images
  .map(
    (i) =>
      `<tr><th scope="row"><a href="${esc(index.images[i.name])}">${esc(i.name)}</a><p>${esc(i.description)}</p></th><td><a href="${esc(i.releaseUrl)}">${esc(i.version)}</a></td><td><time datetime="${esc(i.assetCreatedAt)}">${esc(i.assetCreatedAt.slice(0, 10))}</time></td><td><code>${esc(i.unkernelVersion)}</code></td><td class="num"><a href="${esc(i.url)}">${mib(i.size)}</a></td><td>${hash(i.sha256)}</td></tr>`,
  )
  .join("")}</tbody></table></div>
</section>

<section class="wrap" id="compatibility" aria-labelledby="compat-title">
<p class="eyebrow">Compatibility</p><h2 id="compat-title">Images follow the kernel.</h2>
<p class="lede">Each guest image is built for one unKernel. When an update moves the CLI to a different unKernel, it also prepares matching images for every distro you have cached, so a guest never boots an image built for another kernel.</p>
<div class="scroll"><table><thead><tr><th scope="col">unKernel</th><th scope="col">CLI releases</th><th scope="col">debian, alpine</th><th scope="col">debian:docker</th></tr></thead><tbody>${kernels
  .map(
    (k) =>
      `<tr><th scope="row"><code>${esc(k.version)}</code></th><td>${k.cli.length > 1 ? `${k.cli.at(-1)} – ${k.cli[0]}` : k.cli[0]}</td><td><a href="${unkernelRepo}/releases/tag/v${esc(k.version)}">upstream</a></td><td>${k.docker.join(", ") || "—"}</td></tr>`,
  )
  .join("")}</tbody></table></div>
</section>

<section class="wrap" id="verify" aria-labelledby="verify-title">
<p class="eyebrow">Verification</p><h2 id="verify-title">The registry points. GitHub serves. The CLI checks.</h2>
<ol class="steps">
<li><h3>Read the metadata</h3><p><code>update</code> fetches <code>/v1/cli/stable.json</code>, or the tag you pass with <code>--to</code>, and the debian:docker list when that image is involved.</p></li>
<li><h3>Check the source</h3><p>Each URL must be the exact GitHub Releases address for that tag. An entry that points anywhere else is rejected, along with any size or SHA-256 that isn’t well formed.</p></li>
<li><h3>Check the bytes</h3><p>Downloads land in a staging directory. The CLI compares their size and SHA-256 with the metadata before extracting anything.</p></li>
<li><h3>Swap in place</h3><p>The new binary replaces the old one with a single rename, and only if the installed binary didn’t change meanwhile. A new image revision is activated together with the CLI.</p></li>
</ol>
<p class="lede">You can check an archive by hand the same way:</p>
<pre class="block"><code>curl -fsSLO ${esc(stable.targets[targets[0]].url)}
shasum -a 256 uncontainer-${targets[0]}.tar.gz
<span class="dim"># ${stable.targets[targets[0]].sha256}</span></code></pre>
</section>

<section class="wrap" id="api" aria-labelledby="api-title">
<p class="eyebrow">For machines</p><h2 id="api-title">Static JSON, no keys.</h2>
<dl class="endpoints">${endpoints
  .map(
    ([path, text]) =>
      `<div><dt>${path.includes("{") ? `<code>GET ${path}</code>` : `<a href="${path}"><code>GET ${path}</code></a>`}</dt><dd>${text}</dd></div>`,
  )
  .join("")}</dl>
<p class="lede">Schema ${index.schema}. Clients should ignore fields they don’t recognize. The documents are regenerated from GitHub Releases after every CLI and debian:docker release.</p>
<pre class="block" aria-label="Contents of /v1/cli/stable.json"><span class="dim">/v1/cli/stable.json</span>
<code>${esc(JSON.stringify(stable, null, 2))}</code></pre>
</section>
</main>
<footer class="wrap"><span>unContainer registry</span><nav aria-label="Elsewhere"><a href="${site}/">uncontainer.dev</a><a href="${site}/docs/">Docs</a><a href="${repo}">GitHub</a><a href="/llms.txt">llms.txt</a></nav></footer>
<span role="status" class="sr" id="copy-status"></span>
<script>${copyScript()}</script>
</body></html>
`;

const llms = `# unContainer registry

> Static JSON metadata for unContainer CLI releases and guest images. \`uncontainer update\` reads it. Files download from GitHub Releases and are verified by size and SHA-256.

Stable CLI: ${stable.version} (unKernel ${stable.unkernelVersion}).

## Endpoints

${endpoints.map(([path, text]) => `- [${path}](${host}${path.replace("{tag}", stable.version)}): ${text}`).join("\n")}

## Commands

${updates.map(([cmd, text]) => `- \`${cmd}\`: ${text}`).join("\n")}

## Optional

- [unContainer docs](${site}/llms.txt)
`;

writeFileSync(new URL("index.html", dist), html);
writeFileSync(new URL("llms.txt", dist), llms);
copyFileSync(
  new URL("../site/public/favicon.svg", import.meta.url),
  new URL("favicon.svg", dist),
);

function copyScript() {
  return `for (const b of document.querySelectorAll("[data-copy]")) b.addEventListener("click", async () => {
  const code = b.parentElement.querySelector("code"), status = document.getElementById("copy-status");
  try { await navigator.clipboard.writeText(code.textContent); b.textContent = "Copied"; status.textContent = "Copied."; setTimeout(() => (b.textContent = "Copy"), 1800); }
  catch { const r = document.createRange(); r.selectNodeContents(code); const s = getSelection(); s.removeAllRanges(); s.addRange(r); status.textContent = "Selected. Use your keyboard to copy."; }
});`;
}

function css() {
  return `
:root{color-scheme:dark;--bg:#141516;--panel:#1b1c1e;--paper:#faf6ed;--muted:#b9b7b0;--orange:#ff803d;--ram:#7fd1ae;--line:#404143;--mono:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace}
*{box-sizing:border-box}html{scroll-padding-top:20px}
body{margin:0;background:var(--bg);background-image:linear-gradient(#ffffff05 1px,transparent 1px),linear-gradient(90deg,#ffffff05 1px,transparent 1px);background-size:32px 32px;color:var(--paper);font:16px/1.55 system-ui,sans-serif}
a{color:inherit;text-underline-offset:4px}a:hover{color:var(--orange)}
code{font-family:var(--mono);font-size:.92em}
.wrap{width:min(1120px,calc(100% - 40px));margin-inline:auto}
.skip{position:absolute;left:-999px}.skip:focus{left:12px;top:12px;background:var(--paper);color:var(--bg);padding:8px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
header{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:20px 0;border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:10px;font:700 18px var(--mono);text-decoration:none}
.crumb{font:18px var(--mono);color:var(--orange)}
header nav{margin-left:auto;display:flex;gap:22px;flex-wrap:wrap;font-size:14px}
nav a{text-decoration:none;color:var(--muted)}nav a:hover{color:var(--paper)}
section{padding:72px 0;border-bottom:1px solid var(--line)}
.eyebrow{margin:0 0 10px;font:600 12px var(--mono);text-transform:uppercase;letter-spacing:.12em;color:var(--orange)}
h1{margin:0 0 20px;font-size:clamp(38px,6vw,64px);line-height:1.02;letter-spacing:-.04em}
h1 em{font-style:normal;color:var(--orange)}
h2{margin:0 0 22px;font-size:clamp(26px,3.4vw,36px);line-height:1.1;letter-spacing:-.025em}
h3{margin:0 0 6px;font-size:16px}
.lede{max-width:68ch;color:var(--muted)}.lede code{color:var(--paper)}
.hero{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:56px;align-items:center;padding-top:64px}
.hero .command{margin-top:26px;max-width:460px}
.command{display:flex;align-items:center;gap:10px;padding:11px 12px;border:1px solid var(--line);background:#101112;font-family:var(--mono);font-size:14px}
.command>[aria-hidden]{color:var(--orange)}
.copy{display:flex;align-items:center;gap:10px;flex:1;min-width:0}
.copy code{flex:1;min-width:0;overflow-wrap:anywhere}
button{background:transparent;color:var(--paper);border:1px solid #5c5b58;padding:4px 9px;cursor:pointer;font:12px var(--mono)}
button:hover{border-color:var(--orange);color:var(--orange)}
.stable{border:1px solid var(--line);background:var(--panel);padding:22px;font-family:var(--mono);font-size:14px}
.stable p{margin:0}.stable-head{display:flex;justify-content:space-between;align-items:center;color:var(--muted)}
#stable-title{font-size:22px;color:var(--paper);font-weight:700}#stable-title a{text-decoration:none}
.badge{display:inline-block;font:600 11px var(--mono);text-transform:uppercase;letter-spacing:.1em;color:var(--bg);background:var(--ram);padding:2px 7px;vertical-align:middle}
.kernel{margin-top:8px!important;color:var(--muted)}
.targets{list-style:none;margin:18px 0 0;padding:0}
.targets li{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;padding:12px 0;border-top:1px dashed var(--line)}
.targets li>span{text-align:right;color:var(--muted)}
.targets .hash{grid-column:1/-1}
.hash .copy code{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;overflow-wrap:normal;color:var(--muted)}
.fine{margin-top:14px!important;font-size:12px;color:var(--muted)}
.commands{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:18px}
.commands p{margin:8px 0 0;color:var(--muted);font-size:15px}
.note{margin:26px 0 0;padding-left:14px;border-left:2px solid var(--orange);color:var(--muted);max-width:72ch}
.scroll{overflow-x:auto;border:1px solid var(--line);background:var(--panel)}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{padding:12px 14px;text-align:left;border-bottom:1px solid var(--line);white-space:nowrap;vertical-align:middle}
thead th{font:600 11px var(--mono);text-transform:uppercase;letter-spacing:.1em;color:var(--muted)}
tbody tr:last-child>*{border-bottom:0}
tbody th{font-family:var(--mono)}td{font-family:var(--mono);color:var(--muted)}td a{color:var(--paper)}
.num{text-align:right}
td .hash{display:block;max-width:300px}
.steps{list-style:none;counter-reset:s;margin:0 0 30px;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:22px}
.steps li{counter-increment:s;border-top:2px solid var(--line);padding-top:14px}
.steps li::before{content:"0" counter(s);display:block;margin-bottom:8px;font:600 12px var(--mono);color:var(--orange)}
.steps p{margin:0;color:var(--muted);font-size:15px}.steps code{color:var(--paper)}
.block{margin:0;padding:18px;border:1px solid var(--line);background:#101112;font:13px/1.6 var(--mono);overflow-x:auto}
.dim{color:#8a8983}
.endpoints{margin:0 0 20px;border-top:1px solid var(--line)}
.endpoints div{display:grid;grid-template-columns:minmax(0,340px) 1fr;gap:20px;padding:14px 0;border-bottom:1px solid var(--line)}
.endpoints dt{font-family:var(--mono);font-size:14px}.endpoints dt a{text-decoration:none;color:var(--orange)}
.endpoints dd{margin:0;color:var(--muted)}
footer{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;padding:28px 0 48px;font:14px var(--mono);color:var(--muted)}
footer nav{display:flex;gap:20px;flex-wrap:wrap}
:focus-visible{outline:2px solid var(--orange);outline-offset:3px}
@media (max-width:820px){.hero{grid-template-columns:1fr;gap:36px}header nav{margin-left:0;width:100%}section{padding:52px 0}.endpoints div{grid-template-columns:1fr;gap:4px}.steps{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:520px){.steps{grid-template-columns:1fr}}
`;
}
