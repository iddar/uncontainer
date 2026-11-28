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

export function mapping(title, host, guest, note, outbound = false) {
  return `<div class="mapping"><h3>${title}</h3><div class="endpoints">
    <code>${host}</code><span class="arrow ${outbound ? "left" : ""}" aria-label="${outbound ? "from guest to host" : "from host to guest"}" role="img"></span><code>${guest}</code>
    </div>${note ? `<p>${note}</p>` : ""}</div>`;
}
