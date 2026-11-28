import { randomUUID } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { directories } from "./https-routes.js";

export function announceListener(port: number) {
  const path = join(directories(), "proxy-" + randomUUID());
  Bun.serve({
    unix: path,
    fetch(req) {
      if (req.method === "DELETE") setTimeout(() => process.exit(0), 50);
      return new Response(String(port));
    },
  });
  process.once("exit", () => rmSync(path, { force: true }));
}

export async function listeners(stop = false) {
  const dir = directories();
  const ports = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.startsWith("proxy-")) continue;
    const unix = join(dir, entry);
    try {
      const response = await fetch("http://localhost/", {
        unix,
        method: stop ? "DELETE" : "GET",
        signal: AbortSignal.timeout(1500),
      });
      ports.push(Number(await response.text()));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!["ENOENT", "ECONNREFUSED", "ConnectionRefused"].includes(code ?? ""))
        throw error;
      rmSync(unix, { force: true });
    }
  }
  return ports;
}
