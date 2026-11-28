import { brand, command } from "./components.mjs";

const guides = {
  manual: {
    label: "Manual workflow",
    title: "Two worktrees, two Linux sessions",
    path: "/docs/",
    steps: [
      ["create-worktrees", "Create the worktrees on the host"],
      ["open-first-guest", "Work inside the first guest"],
      ["switch-worktrees", "Switch branches by switching directories"],
      ["reuse-session", "Return to the first session"],
      ["clean-up", "Close the sessions and remove the checkouts"],
    ],
  },
  agents: {
    label: "Agent workflow",
    title: "Compare two agent previews",
    path: "/docs/agents/",
    steps: [
      ["prepare-app", "Give both agents the same starting point"],
      ["start-agents", "Start one chat in each worktree"],
      ["compare-previews", "Test both versions from the host"],
      ["finish-review", "Finish the review"],
    ],
  },
};

function stepHeading(guide, index) {
  const [id, title] = guide.steps[index];
  return `<h2 id="${id}" tabindex="-1">${index + 1}. ${title}</h2>`;
}

function guidePage(guide, article) {
  const all = Object.values(guides);
  const other = guide === guides.manual ? guides.agents : guides.manual;
  const links = all
    .map(
      (item) =>
        `<a href="${item.path}"${item === guide ? ' aria-current="page"' : ""}>${item.label}</a>`,
    )
    .join("");
  const steps = guide.steps
    .map(([id, title]) => `<li><a href="#${id}">${title}</a></li>`)
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${guide.title} · unContainer Docs</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><script defer src="/copy.js"></script></head>
<body><a class="skip" href="#main">Skip to guide</a><header><div class="bar">${brand()}<nav aria-label="Main"><a href="/">Overview</a><a href="/#install">Install ↓</a></nav></div></header>
<div class="docs-layout"><aside class="docs-sidebar"><nav aria-label="Documentation"><strong>Guides</strong>${links}</nav>
<details open><summary>On this page</summary><nav aria-label="On this page"><ol>${steps}</ol></nav></details></aside>
<main class="guide" id="main"><article><p class="platform">unContainer Docs / ${guide.label}</p>${article}
<nav class="docs-end" aria-label="Guide navigation"><a href="${other.path}">${guide === guides.manual ? "Next guide →" : "← Previous guide"}<strong>${other.title}</strong></a><a href="#main">Back to top ↑</a></nav>
<span class="sr" role="status" id="copy-status"></span></article></main></div></body></html>`;
}

export function worktreeGuide() {
  const block = (...lines) => command(lines.join("\n"), true);
  const guide = guides.manual;
  const heading = (index) => stepHeading(guide, index);
  return guidePage(
    guide,
    `<h1>${guide.title}.</h1>
<p class="lead">Use one terminal to check out two branches, build in one Linux guest, and verify that the other guest has its own state.</p>
<p>Start inside a local Git repository with at least one commit. You’ll need Git, tar and the <a href="/#install">unContainer CLI</a> on a supported host. The first session downloads the guest image. Pick unused branch names and sibling directories for this exercise.</p>

${heading(0)}
<p>Git creates each directory and checks out a new branch at the current commit. Your original checkout stays where it is. Uncommitted edits in it stay there too. Keep this terminal open so the path variables remain available.</p>
${block("repo=$(git rev-parse --show-toplevel)", 'api="$repo/../uc-demo-api"', 'review="$repo/../uc-demo-review"', 'git -C "$repo" worktree add -b uc-demo/api "$api" HEAD', 'git -C "$repo" worktree add -b uc-demo/review "$review" HEAD', 'git -C "$repo" worktree list')}
<p>You should see your original checkout plus entries for <code>uc-demo/api</code> and <code>uc-demo/review</code>.</p>

${heading(1)}
<p>Change directories on the host to select the API worktree. Opening the session copies that checkout into <code>/work</code>. The shell after <code>session exec --</code> runs inside Linux.</p>
${block('cd "$api"', "uncontainer session open --publish 3000", "uncontainer session exec -- pwd", "uncontainer session exec -- ls -a")}
<p>Expect <code>/work</code> and your project files. Make a small stand-in for a build artifact, then read it in a separate invocation. You should see <code>API build ready</code>.</p>
${block("uncontainer session exec -- sh -c 'echo \"API build ready\" > /tmp/uc-demo-artifact'", "uncontainer session exec -- cat /tmp/uc-demo-artifact")}

${heading(2)}
<p>Open the review guest and check for the artifact. Both guests can publish port 3000 because each gets its own loopback port on the host.</p>
${block('cd "$review"', "uncontainer session open --publish 3000", "uncontainer session exec -- sh -c 'test ! -e /tmp/uc-demo-artifact && echo \"Separate guest\"'", "uncontainer session list --json")}
<p>Expect <code>Separate guest</code>. Find each worktree’s path in the session list and compare its <code>forwards</code> entries. If you start your project’s server on guest port 3000, reach that specific branch at <code>127.0.0.1</code> using its assigned host port.</p>

${heading(3)}
${block('cd "$api"', "uncontainer session open", "uncontainer session exec -- cat /tmp/uc-demo-artifact")}
<p>You should see <code>API build ready</code> again. For real work, edit source in the host worktree. Use <code>uncontainer run -- …</code> to check a fresh copy, or close and reopen the session to pick up later host edits. Save any needed guest output before closing.</p>

${heading(4)}
<p>When you’re done with both guests, close each one from its worktree. Return to the original checkout before asking Git to remove the two directories.</p>
${block('cd "$api"', "uncontainer session close", 'cd "$review"', "uncontainer session close", 'cd "$repo"', 'git worktree remove "$api"', 'git worktree remove "$review"', "git worktree list")}
<p>The two branch names remain available in Git. If Git reports local changes during removal, inspect and save the work you want to keep.</p>`,
  );
}

function agentBrief(branch, version) {
  return `<h3>Agent ${version} · <code>demo/${branch}</code></h3>
<p>Open ${branch} as the working directory in its own Codex or Claude Code chat. Give it this prompt:</p>
<blockquote>Use the uncontainer skill. Confirm that your current branch is demo/${branch}. Edit public/index.html on the host so its heading reads “${version} preview”. Commit that change on this branch. Then open a fresh Debian session for this worktree with <code>uncontainer session open --publish 3000</code>. Start the preview with <code>uncontainer session exec -- sh -c 'perl server.pl &lt;/dev/null &gt;/tmp/preview.log 2&gt;&amp;1 &amp;'</code>. Read the assigned host port from this worktree’s entry in <code>uncontainer session list --json</code>. Fetch the URL from the host and check the heading. Leave the session running and report the branch, session ID, URL and heading.</blockquote>`;
}

export function agentGuide() {
  const block = (...lines) => command(lines.join("\n"), true);
  const guide = guides.agents;
  const heading = (index) => stepHeading(guide, index);
  return guidePage(
    guide,
    `<h1>${guide.title}.</h1><p class="lead">Give two coding agents the same starting app. Each changes a heading on its own branch, serves the result on guest port 3000, and hands you a different local URL.</p>
<p>You’ll need the unContainer CLI on a supported host, Git, curl, jq, npx, and two Codex or Claude Code chats able to run local commands. The first guest boot needs network access on the host. The demo app uses Perl from the default Debian guest.</p>
${heading(0)}
<p>From a parent directory, create a small local repository using fresh directory and branch names. Keep this terminal open for the final comparison.</p>
${block("mkdir uc-agent-demo && cd uc-agent-demo", "git init", "mkdir public", "echo '<h1>Original preview</h1>' > public/index.html")}
<p>Save <a href="./server.pl" download="server.pl">the demo HTTP server</a> as <code>server.pl</code> in the repository root. Install the skill at project scope and commit the baseline so both worktrees inherit it.</p>
${block("npx skills add iddar/uncontainer --skill uncontainer -a codex claude-code -y", "git add .", 'git commit -m "Add preview app and unContainer skill"', "repo=$(pwd -P)", "git worktree add -b demo/amber ../amber HEAD", "git worktree add -b demo/slate ../slate HEAD")}
${heading(1)}
<p>Open the two sibling directories as existing checkouts. Each agent edits its host file before opening its guest, so the Linux snapshot includes its version. Both can work at the same time.</p>
${agentBrief("amber", "Amber")}${agentBrief("slate", "Slate")}
${heading(2)}
<p>Back in the original terminal, look up each worktree by its full path and guest port. Use the actual URLs printed here in two browser tabs. The addresses stay valid while the sessions are running.</p>
${block("preview_url() {", '  tree=$(cd "$1" && pwd -P) || return 1', '  port=$(uncontainer session list --json | jq -er --arg tree "$tree" \'', "    .[] | select(.worktree == $tree) | .forwards[]", "    | select(.guest == 3000) | .host') || return 1", '  printf "http://127.0.0.1:%s/\\n" "$port"', "}", 'amber_url=$(preview_url "$repo/../amber")', 'slate_url=$(preview_url "$repo/../slate")', 'printf "Amber: %s\\nSlate: %s\\n" "$amber_url" "$slate_url"')}
${block('curl -fsS --retry 5 --retry-all-errors --retry-delay 1 "$amber_url" | grep -F "Amber preview"', 'curl -fsS --retry 5 --retry-all-errors --retry-delay 1 "$slate_url" | grep -F "Slate preview"')}
<p>Both checks should match. Each guest has its own listener on port 3000. Publishing without a host port lets the OS assign two different loopback ports. If a check fails, compare the worktree paths and ports with the agents’ reports. If the server failed to start, inspect <code>/tmp/preview.log</code> with <code>session exec -- cat</code> from that worktree.</p>
${heading(3)}<p>Once the agents are done and you’ve compared both pages, stop their sessions and remove the checkouts. The two commits remain on their branches for inspection.</p>
${block('(cd "$repo/../amber" && uncontainer session close)', '(cd "$repo/../slate" && uncontainer session close)', 'git -C "$repo" worktree remove ../amber', 'git -C "$repo" worktree remove ../slate', 'git -C "$repo" diff demo/amber demo/slate -- public/index.html')}`,
  );
}
