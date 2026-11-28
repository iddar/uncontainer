#!/usr/bin/env bun
import { openWorktree } from "./worktree.js";

const usage = `Usage:
  uncontainer run [--forward HOST:GUEST] -- <command> [args...]
  uncontainer session open [--forward HOST:GUEST]
  uncontainer session exec -- <command> [args...]
  uncontainer session list
  uncontainer session close [id]
  uncontainer session prune [--dry-run]`;

async function main([action, ...tokens]: string[]) {
  if (action === "--help" || action === "-h") {
    console.log(usage);
    return 0;
  }
  if (action === "--session-worker" && Bun.isStandaloneExecutable) {
    const { runSessionWorker } = await import("./sessions.js");
    await runSessionWorker();
    return process.exitCode ?? 0;
  }
  const operation = action === "session" ? tokens.shift() : null;
  const forwards = [];
  while (
    (action === "run" || operation === "open") &&
    tokens[0] === "--forward"
  ) {
    tokens.shift();
    const spec = tokens.shift() ?? "";
    const ports = spec.split(":").map(Number);
    if (
      !/^\d{1,5}:\d{1,5}$/.test(spec) ||
      ports.some((port) => port < 1 || port > 65535)
    ) {
      console.error(
        "--forward expects HOST:GUEST with both ports between 1 and 65535",
      );
      return 2;
    }
    forwards.push({ host: ports[0], guest: ports[1] });
  }
  if (action === "session") {
    const { session } = await import("./sessions.js");
    return session(operation ?? "", tokens, forwards);
  }
  const [separator, command, ...args] = tokens;
  if (action !== "run" || separator !== "--" || !command) {
    console.error(usage);
    return 2;
  }
  const worktree = await openWorktree({ forwards });
  try {
    return await worktree.run(command, args);
  } finally {
    await worktree.close();
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(
    "uncontainer:",
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
}
