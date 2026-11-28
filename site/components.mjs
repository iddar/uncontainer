export function brand() {
  return `<a class="brand" href="/" aria-label="unContainer home"><img src="/favicon.svg" width="28" height="28" alt="">unContainer</a>`;
}

export function command(text, copy = false) {
  const escaped = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `<div class="command"><span aria-hidden="true">$</span><code>${escaped}</code>${copy ? '<button type="button" data-copy>Copy</button>' : ""}</div>`;
}

export function architecture() {
  return `<figure class="cutaway" id="architecture">
    <figcaption>Inside unContainer</figcaption>
    <div class="host"><div class="layer-label">Host userspace</div>
      <div class="cli">uncontainer CLI <b aria-hidden="true">↓</b></div>
      <div class="engine"><div class="layer-label">unkernel</div>
        <div class="guest"><strong>Guest userspace</strong><p>Debian or Alpine · ARM64</p>
          <div class="processes"><span>Processes</span><span>Services</span><span>/work</span></div>
          <small>Docker Engine + Compose with debian:docker</small>
        </div>
        <div class="kernel">Linux kernel <span>WebAssembly</span></div>
      </div>
    </div><div class="foundation">Host operating system</div>
  </figure>`;
}

export function fleet() {
  const rows = [
    ["feat/api", "57155"],
    ["fix/login", "57161"],
    ["chore/deps", "57170"],
  ]
    .map(
      ([branch, port]) => `<li><code class="branch">${branch}</code>
      <span class="wire" aria-hidden="true"></span>
      <span class="vm"><b>Linux</b> :3000<small>files · processes · Docker</small></span>
      <span class="wire" aria-hidden="true"></span>
      <code class="port">127.0.0.1:${port}</code></li>`,
    )
    .join("");
  return `<figure class="fleet" aria-labelledby="fleet-caption">
    <figcaption id="fleet-caption">Three worktrees, three isolated sessions</figcaption>
    <div class="fleet-head" aria-hidden="true"><span>Worktree</span><span>Guest, in memory</span><span>Host port</span></div>
    <ul>${rows}</ul>
    <div class="disk" aria-label="Host disk">
      <div class="disk-title"><span>Host disk</span><span>budget <code>cacheMaxSize</code></span></div>
      <div class="disk-bar" aria-hidden="true"><span class="images"></span><span class="caches"></span></div>
      <dl><dt><i class="images"></i>Guest images</dt><dd>one per distro, shared</dd>
      <dt><i class="caches"></i>Package downloads</dt><dd>compressed, capped</dd>
      <dt><i class="none"></i>Builds, node_modules, volumes</dt><dd>never written here</dd></dl>
    </div>
  </figure>`;
}

export function snippet(text, label) {
  const escaped = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `<div class="command snippet">${label ? `<span class="snippet-label">${label}</span>` : ""}<code>${escaped}</code><button type="button" data-copy>Copy</button></div>`;
}

export const origin = "https://uncontainer.dev";

const attr = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");

// Shared <head> tags: description, canonical URL, Open Graph and Twitter card.
export function meta({ title, description, path, type = "website" }) {
  const url = origin + path;
  const image = `${origin}/og.png`;
  return `<meta name="description" content="${attr(description)}">
<script defer src="https://assets.onedollarstats.com/stonks.js"></script>
<link rel="canonical" href="${url}">
<meta property="og:type" content="${type}"><meta property="og:site_name" content="unContainer">
<meta property="og:title" content="${attr(title)}"><meta property="og:description" content="${attr(description)}">
<meta property="og:url" content="${url}"><meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="unContainer: a Linux for every agent. Your disk stays flat.">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${attr(title)}">
<meta name="twitter:description" content="${attr(description)}"><meta name="twitter:image" content="${image}">`;
}
