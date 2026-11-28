import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const entrypoint = join(import.meta.dir, "../src/cli.ts");

function cli(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, entrypoint, ...args], {
    cwd,
    timeout: 120_000,
  });
  if (result.signalCode) throw new Error(String(result.signalCode));
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

test("run forwards output and exit status and preserves the checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "uncontainer-ci-"));
  try {
    await writeFile(join(root, "message.txt"), "original");
    expect(
      cli(
        root,
        "run",
        "--",
        "sh",
        "-ec",
        "cat message.txt; echo changed > message.txt; echo warning >&2; exit 7",
      ),
    ).toEqual({
      code: 7,
      stdout: "original",
      stderr: "warning\n",
    });
    expect(await readFile(join(root, "message.txt"), "utf8")).toBe("original");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 130_000);

test("session state survives between commands and can be closed by ID after worktree removal", async () => {
  const root = await mkdtemp(join(tmpdir(), "uncontainer-agent-"));
  let id = "";
  try {
    const opened = cli(root, "session", "open");
    expect(opened.code).toBe(0);
    id = opened.stdout.split("\t")[0];
    expect(cli(root, "session", "open").stdout).toBe(opened.stdout);
    expect(
      cli(root, "session", "exec", "--", "sh", "-c", "echo ready > marker")
        .code,
    ).toBe(0);
    expect(cli(root, "session", "exec", "--", "cat", "marker").stdout).toBe(
      "ready\n",
    );
    await rm(root, { recursive: true });
    expect(cli(tmpdir(), "session", "prune", "--dry-run").stdout).toContain(id);
    expect(cli(tmpdir(), "session", "list").stdout).toContain(id);
    expect(cli(tmpdir(), "session", "close", id).code).toBe(0);
    expect(cli(tmpdir(), "session", "list").stdout).not.toContain(id);
    id = "";
  } finally {
    if (id) cli(tmpdir(), "session", "close", id);
    await rm(root, { recursive: true, force: true });
  }
}, 130_000);
