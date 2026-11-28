// Run with Bun, from the worktree to copy. The coordinator supplies the schedule.
import { createInterface } from "node:readline";
import { openWorktree } from "../src/worktree.js";

const tree = await openWorktree();
try {
  for await (const line of createInterface({ input: process.stdin })) {
    const commands: [string, ...string[]][] = JSON.parse(line);
    const codes = await Promise.all(
      commands.map(([file, ...args]) => tree.run(file, args)),
    );
    if (codes.some((code) => code !== 0))
      throw new Error("Guest command failed: " + codes);
    console.log("DONE");
  }
} finally {
  await tree.close();
}
