// Renders the registry landing page from the JSON that registry/build.py wrote.
// Run after build.py: node registry/page.mjs
// The page covers what the registry publishes. How to update lives in the docs.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

const dist = new URL("./dist/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, dist), "utf8"));

const host = "https://registry.uncontainer.dev";
const site = "https://uncontainer.dev";
const updateDocs = `${site}/docs/update/`;
const repo = "https://github.com/iddar/uncontainer";

const index = read("v1/index.json");
const stable = read("v1/cli/stable.json");
const releases = Object.values(index.cli.releases).map((path) =>
  read(path.slice(1)),
);
// Image name → entries, newest first, in the order the index lists them.
const images = Object.entries(index.images).map(([name, path]) => ({
  name,
  path,
  entries: read(path.slice(1)),
}));
const targets = Object.keys(stable.targets);

const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const mib = (bytes) =>
  bytes < 10 * 2 ** 20
    ? (bytes / 2 ** 20).toFixed(1) + " MiB"
    : Math.round(bytes / 2 ** 20) + " MiB";
const short = (k) => k.replace(/^(\d+\.\d+\.\d+-\d+)-.*/, "$1");
// Debian package versions carry a revision suffix, such as 26.1.5+dfsg1.
const upstream = (v) => v.split(/[+~-]/)[0];
const copy = (text) =>
  `<span class="copy"><code>${esc(text)}</code><button type="button" data-copy>Copy</button></span>`;
const command = (text) =>
  `<div class="command"><span aria-hidden="true">$</span>${copy(text)}</div>`;
const hash = (sha) => `<span class="hash" title="${sha}">${copy(sha)}</span>`;
const notes = (tag) => `${repo}/releases/tag/${tag}`;
const label = (image) =>
  image.name === "debian:docker" ? "v" + image.version : image.version;
const source = (image) =>
  image.releaseUrl.startsWith(repo) ? "unContainer" : "unKernel";

// One row per unKernel: the CLI releases that boot it and the images built for it.
const kernels = [];
for (const release of releases) {
  let group = kernels.find((k) => k.version === release.unkernelVersion);
  if (!group)
    kernels.push((group = { version: release.unkernelVersion, cli: [] }));
  group.cli.push(release.version);
}
const built = (kernel, name) =>
  images
    .find((i) => i.name === name)
    .entries.filter((e) => e.unkernelVersion === kernel)
    .map(label);

const endpoints = [
  ["/v1/index.json", "Schema version and links to every document below."],
  ["/v1/cli/stable.json", `The latest stable CLI, now ${stable.version}.`],
  [
    "/v1/cli/{tag}.json",
    "One CLI release: its unKernel and, per platform, the archive URL, size and SHA-256.",
  ],
  ...images.map(({ name, path }) => [
    path,
    `Every ${name} image, newest first.`,
  ]),
];

const fields = [
  [
    "CLI release",
    "<code>version</code>, <code>published</code>, <code>unkernelVersion</code>, <code>targets.{platform}.url</code>, <code>.size</code>, <code>.sha256</code>",
  ],
  [
    "Every image",
    "<code>name</code>, <code>version</code>, <code>description</code>, <code>unkernelVersion</code>, <code>architecture</code>, <code>format</code>, <code>file</code>, <code>url</code>, <code>size</code>, <code>sha256</code>, <code>published</code>, <code>publishedAt</code>, <code>assetCreatedAt</code>, <code>releaseUrl</code>",
  ],
  [
    "debian, alpine",
    "Adds <code>imageId</code>, <code>abi</code> and <code>base</code> from the unKernel distro index.",
  ],
  [
    "debian:docker",
    "Adds <code>dockerVersion</code> and <code>composeVersion</code>. <code>version</code> is the revision number.",
  ],
];

const title = "unContainer registry: releases, images and checksums";
const description = `Metadata for every unContainer CLI release and guest image, with sizes and SHA-256 checksums. Stable is ${stable.version}.`;
const archive = stable.targets[targets[0]];

const imageCard = ({
  name,
  path,
  entries: [latest, ...older],
}) => `<article class="image">
<div class="image-head"><h3>${esc(name)}</h3><span class="version">${esc(label(latest))}</span></div>
<p class="desc">${esc(latest.description)}</p>
<dl>
${latest.dockerVersion ? `<div><dt>Docker</dt><dd>Engine ${esc(upstream(latest.dockerVersion))} · Compose ${esc(upstream(latest.composeVersion))}</dd></div>` : ""}
<div><dt>Download</dt><dd><a href="${esc(latest.url)}">${esc(latest.file)}</a> · ${mib(latest.size)}</dd></div>
<div><dt>Built for</dt><dd>unKernel <code>${esc(short(latest.unkernelVersion))}</code> · ${esc(latest.architecture)} · ${esc(latest.format)}</dd></div>
<div><dt>Published</dt><dd><a href="${esc(latest.releaseUrl)}">${esc(latest.published)}</a> in ${source(latest)} releases</dd></div>
${latest.imageId ? `<div><dt>Image ID</dt><dd><code>${esc(latest.imageId)}</code></dd></div>` : ""}
</dl>
${hash(latest.sha256)}
<p class="fine">${older.length ? `Earlier: ${older.map((e) => `<a href="${esc(e.releaseUrl)}">${esc(label(e))}</a>`).join(", ")} · ` : ""}<a href="${path}">${path}</a></p>
</article>`;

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
<nav aria-label="Registry"><a href="#images">Images</a><a href="#releases">CLI releases</a><a href="#compatibility">Compatibility</a><a href="#api">API</a><a href="${updateDocs}">How updating works</a></nav></header>
<main id="main">
<section class="wrap hero">
<div><p class="eyebrow">Release registry</p>
<h1>Every release, every image, <em>every checksum.</em></h1>
<p class="lede">Metadata for each unContainer CLI release and guest image: where the file lives, how big it is and its SHA-256. The files themselves are served by GitHub Releases. <code>uncontainer update</code> reads this registry; <a href="${updateDocs}">the docs explain how</a>.</p>
${command(`curl -fsSL ${host}/v1/index.json`)}</div>
<aside class="stable" aria-labelledby="stable-title">
<div class="stable-head"><p id="stable-title"><span class="badge">Stable CLI</span> <a href="${notes(stable.version)}">${esc(stable.version)}</a></p><p>${esc(stable.published)}</p></div>
<p class="kernel">unKernel <code>${esc(stable.unkernelVersion)}</code></p>
<ul class="targets">${targets
  .map((t) => {
    const a = stable.targets[t];
    return `<li><a href="${esc(a.url)}">${t}</a><span>${mib(a.size)}</span>${hash(a.sha256)}</li>`;
  })
  .join("")}</ul>
<p class="fine">SHA-256 of each <code>.tar.gz</code> archive.</p>
</aside>
</section>

<section class="wrap" id="images" aria-labelledby="images-title">
<p class="eyebrow">Guest images</p><h2 id="images-title">${images.length} images, all read-only and shared.</h2>
<p class="lede">Each guest boots from one of these images. Every image is built for one unKernel. The latest of each is shown here.</p>
<div class="images">${images.map(imageCard).join("")}</div>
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

<section class="wrap" id="compatibility" aria-labelledby="compat-title">
<p class="eyebrow">Compatibility</p><h2 id="compat-title">Images follow the kernel.</h2>
<p class="lede">A CLI release boots one unKernel, and only images built for that unKernel run on it. Match on <code>unkernelVersion</code>.</p>
<div class="scroll"><table><thead><tr><th scope="col">unKernel</th><th scope="col">CLI releases</th>${images
  .map((i) => `<th scope="col">${esc(i.name)}</th>`)
  .join("")}</tr></thead><tbody>${kernels
  .map(
    (k) =>
      `<tr><th scope="row"><code>${esc(k.version)}</code></th><td>${k.cli.length > 1 ? `${k.cli.at(-1)} – ${k.cli[0]}` : k.cli[0]}</td>${images
        .map((i) => `<td>${built(k.version, i.name).join(", ") || "—"}</td>`)
        .join("")}</tr>`,
  )
  .join("")}</tbody></table></div>
</section>

<section class="wrap" id="api" aria-labelledby="api-title">
<p class="eyebrow">For machines</p><h2 id="api-title">Static JSON, no keys.</h2>
<dl class="endpoints">${endpoints
  .map(
    ([path, text]) =>
      `<div><dt>${path.includes("{") ? `<code>GET ${path}</code>` : `<a href="${path}"><code>GET ${path}</code></a>`}</dt><dd>${text}</dd></div>`,
  )
  .join("")}</dl>
<h3>Fields</h3>
<div class="scroll"><table class="fields"><tbody>${fields
  .map(
    ([what, text]) => `<tr><th scope="row">${what}</th><td>${text}</td></tr>`,
  )
  .join("")}</tbody></table></div>
<p class="lede">Schema ${index.schema}. Clients should ignore fields they don’t recognize. Every URL points at a GitHub Releases asset, and the documents are regenerated from those releases after each CLI and debian:docker release.</p>
<h3>Check a download by hand</h3>
<pre class="block"><code>curl -fsSLO ${esc(archive.url)}
shasum -a 256 uncontainer-${targets[0]}.tar.gz
<span class="dim"># expected: ${archive.sha256}</span></code></pre>
</section>
</main>
<footer class="wrap"><span>unContainer registry</span><nav aria-label="Elsewhere"><a href="${site}/">uncontainer.dev</a><a href="${updateDocs}">Update docs</a><a href="${repo}">GitHub</a><a href="/llms.txt">llms.txt</a></nav></footer>
<span role="status" class="sr" id="copy-status"></span>
<script>${copyScript()}</script>
</body></html>
`;

const llms = `# unContainer registry

> Static JSON metadata for unContainer CLI releases and guest images: download URL, size and SHA-256 of each file. The files are served by GitHub Releases. \`uncontainer update\` reads this registry.

Stable CLI: ${stable.version} (unKernel ${stable.unkernelVersion}). Images: ${images.map((i) => `${i.name} ${label(i.entries[0])}`).join(", ")}.

## Endpoints

${endpoints.map(([path, text]) => `- [${path}](${host}${path.replace("{tag}", stable.version)}): ${text}`).join("\n")}

## Optional

- [How updating works](${updateDocs})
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
h2{margin:0 0 18px;font-size:clamp(26px,3.4vw,36px);line-height:1.1;letter-spacing:-.025em}
h3{margin:34px 0 12px;font-size:17px}
.lede{max-width:68ch;color:var(--muted);margin:0 0 26px}.lede code{color:var(--paper)}
.hero{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:56px;align-items:center;padding-top:64px}
.hero .command{max-width:520px}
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
.fine{margin:14px 0 0;font-size:12px;color:var(--muted);font-family:var(--mono)}
.images{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:18px}
.image{display:flex;flex-direction:column;border:1px solid var(--line);background:var(--panel);padding:22px}
.image-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.image h3{margin:0;font:700 20px var(--mono)}
.version{font:600 15px var(--mono);color:var(--ram)}
.desc{margin:8px 0 16px;color:var(--muted);font-size:15px}
.image dl{margin:0 0 16px;font-size:13px}
.image dl div{display:grid;grid-template-columns:86px 1fr;gap:10px;padding:7px 0;border-top:1px dashed var(--line)}
.image dt{color:var(--muted);font-family:var(--mono);font-size:12px;text-transform:uppercase;letter-spacing:.06em}
.image dd{margin:0;font-family:var(--mono);overflow-wrap:anywhere}
.image .hash{margin-top:auto}
.image .fine a{color:var(--muted)}
.scroll{overflow-x:auto;border:1px solid var(--line);background:var(--panel)}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{padding:12px 14px;text-align:left;border-bottom:1px solid var(--line);white-space:nowrap;vertical-align:middle}
thead th{font:600 11px var(--mono);text-transform:uppercase;letter-spacing:.1em;color:var(--muted)}
tbody tr:last-child>*{border-bottom:0}
tbody th{font-family:var(--mono)}td{font-family:var(--mono);color:var(--muted)}td a{color:var(--paper)}
.fields td{white-space:normal;line-height:1.9;font-family:system-ui,sans-serif}.fields code{color:var(--paper)}
.num{text-align:right}
.block{margin:0;padding:18px;border:1px solid var(--line);background:#101112;font:13px/1.6 var(--mono);overflow-x:auto}
.dim{color:#8a8983}
.endpoints{margin:0;border-top:1px solid var(--line)}
.endpoints div{display:grid;grid-template-columns:minmax(0,340px) 1fr;gap:20px;padding:14px 0;border-bottom:1px solid var(--line)}
.endpoints dt{font-family:var(--mono);font-size:14px}.endpoints dt a{text-decoration:none;color:var(--orange)}
.endpoints dd{margin:0;color:var(--muted)}
#api .lede{margin-top:18px}
footer{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;padding:28px 0 48px;font:14px var(--mono);color:var(--muted)}
footer nav{display:flex;gap:20px;flex-wrap:wrap}
:focus-visible{outline:2px solid var(--orange);outline-offset:3px}
@media (max-width:820px){.hero{grid-template-columns:1fr;gap:36px}header nav{margin-left:0;width:100%}section{padding:52px 0}.endpoints div{grid-template-columns:1fr;gap:4px}}
`;
}
