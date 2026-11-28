// bun probe-services.ts
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openWorktree } from "../src/worktree.js";

const api = `use strict;
use warnings;
use IO::Socket::INET;
my ($id) = @ARGV;
my $server = IO::Socket::INET->new(
    LocalAddr => "127.0.0.1", LocalPort => 3000, Listen => 8, ReuseAddr => 1
) or die "listen: $!";
while (my $client = $server->accept()) {
    while (my $line = <$client>) { last if $line eq "\\r\\n"; }
    my $body = "api-$id";
    print {$client} "HTTP/1.0 200 OK\\r\\nContent-Length: ", length($body), "\\r\\n\\r\\n", $body;
    close $client;
}
`;
const client = `set -eu
cd /work/apps/web
body=$(curl -fsS --noproxy '*' --retry 10 --retry-connrefused --retry-delay 1 --max-time 2 http://127.0.0.1:3000/)
test "$body" = "api-$1"
printf 'Client %s received %s\\n' "$1" "$body"
`;

async function check(
  tree: Awaited<ReturnType<typeof openWorktree>>,
  id: string,
) {
  const code = await tree.run("sh", ["apps/web/check.sh", id]);
  if (code !== 0) throw new Error(`Client ${id} exited with code ${code}`);
}

async function serve(
  tree: Awaited<ReturnType<typeof openWorktree>>,
  id: string,
) {
  try {
    return await tree.run("perl", ["apps/api/server.pl", id]);
  } catch (error) {
    return error; // Stopping a running kernel also ends its pending relay.
  }
}

const cwd = process.cwd();
const fixture = await mkdtemp(join(tmpdir(), "uncontainer-services-"));
const sessions = new Set<Awaited<ReturnType<typeof openWorktree>>>();
try {
  await mkdir(join(fixture, "apps/api"), { recursive: true });
  await mkdir(join(fixture, "apps/web"));
  await writeFile(join(fixture, "apps/api/server.pl"), api);
  await writeFile(join(fixture, "apps/web/check.sh"), client);
  process.chdir(fixture);
  const a = await openWorktree();
  sessions.add(a);
  const b = await openWorktree();
  sessions.add(b);
  const servingA = serve(a, "A");
  const servingB = serve(b, "B");
  await Promise.all([check(a, "A"), check(b, "B")]);
  await a.close();
  sessions.delete(a);
  await servingA;
  console.log("Session A closed");
  await check(b, "B");
  await b.close();
  sessions.delete(b);
  await servingB;
} finally {
  await Promise.all([...sessions].map((tree) => tree.close()));
  process.chdir(cwd);
  await rm(fixture, { recursive: true, force: true });
}
