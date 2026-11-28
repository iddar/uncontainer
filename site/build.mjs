import { cp, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { home } from "./home.mjs";

import { docsPages, llmsTxt } from "./docs.mjs";
import { origin } from "./components.mjs";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
await writeFile("dist/index.html", home());
for (const { path, html } of docsPages()) {
  await mkdir(`dist${path}`, { recursive: true });
  await writeFile(`dist${path}index.html`, html);
}
await writeFile("dist/llms.txt", llmsTxt(origin));
