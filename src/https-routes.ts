import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, lstatSync, realpathSync, rmSync } from "node:fs";
import { currentRoot } from "./project.js";

export const domain = "uncontainer.localhost";
export const home = join(
  process.env.XDG_DATA_HOME || join(homedir(), ".local/share"),
  "uncontainer/https",
);
function privateDirectory(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid!() ||
    stat.mode & 0o077
  )
    throw new Error(
      `Expected a directory owned by this account with permissions 0700: ${path}`,
    );
}
export function directories() {
  privateDirectory(home);
  const id = createHash("sha256")
    .update(realpathSync(home))
    .digest("hex")
    .slice(0, 12);
  const runtime = `/tmp/uncontainer-https-${process.getuid!()}-${id}`;
  privateDirectory(runtime);
  return runtime;
}
export function registry() {
  directories();
  const db = new Database(join(home, "routes.sqlite"), { create: true });
  db.exec(
    "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS routes (name TEXT PRIMARY KEY, owner TEXT NOT NULL, generation TEXT);",
  );
  return db;
}
export function parseRoute(spec: string) {
  const parts =
    /^(?:([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?):)?([1-9]\d{0,4})$/.exec(spec);
  if (!parts || Number(parts[2]) > 65535)
    throw new Error("--https expects [NAME:]GUEST_PORT");
  const owner = currentRoot();
  return {
    name:
      parts[1] ?? createHash("sha256").update(owner).digest("hex").slice(0, 12),
    owner,
    port: Number(parts[2]),
  };
}
export function instance(route: ReturnType<typeof parseRoute>) {
  const generation = randomUUID();
  const socket = join(directories(), generation);
  const db = registry();
  const replace = db.transaction(() => {
    const previous = db
      .query<{ owner: string; generation: string | null }, [string]>(
        "SELECT owner,generation FROM routes WHERE name=?",
      )
      .get(route.name);
    if (previous && previous.owner !== route.owner)
      throw new Error(`HTTPS name "${route.name}" belongs to another worktree`);
    db.query(
      "INSERT INTO routes VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET generation=excluded.generation",
    ).run(route.name, route.owner, generation);
    return previous?.generation;
  });
  return {
    socket,
    register() {
      const previous = replace.immediate();
      if (previous && previous !== generation)
        rmSync(join(directories(), previous), { force: true });
    },
    close() {
      try {
        db.query(
          "UPDATE routes SET generation=NULL WHERE name=? AND generation=?",
        ).run(route.name, generation);
      } finally {
        db.close();
      }
    },
  };
}
