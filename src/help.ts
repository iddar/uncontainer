import { distros } from "./project.js";

type Row = [label: string, description: string];
type Page = {
  description: string;
  usage?: string;
  options?: Row[];
  examples: string[];
};

const guestOptions: Row[] = [
  ["--profile NAME", "Apply a named project profile."],
  ["--distro DISTRO", "Choose " + distros.join(", ") + "."],
  ["--cpus N", "Assign 1 to 16 guest CPUs (default 1)."],
  ["--memory SIZE", "Set guest RAM from 128MiB to 4GiB."],
  ["--network none|full", "Set outbound access (default none)."],
  ["--allow HOST:PORT", "Allow one endpoint. Repeat in place of --network."],
  [
    "--publish [HOST:]GUEST",
    "Forward a loopback port. Omit HOST for a free port.",
  ],
  ["--forward [HOST:]GUEST", "Alias for --publish."],
  ["--yes", "Approve the optional debian:docker download."],
];

const pages: Record<string, Page> = {
  "": {
    description: "Run Linux commands in a disposable guest.",
    usage: "<command> [options]",
    options: [
      ["-h, --help", "Show help."],
      ["--version", "Print the unContainer version."],
    ],
    examples: ["run -- uname -a", "run --distro alpine -- cat /etc/os-release"],
  },
  update: {
    description: "Update the CLI and previously cached guest images.",
    usage: "[cli | image DISTRO] [options]",
    options: [
      ["--check", "Show the download plan."],
      ["--yes", "Apply without prompting."],
    ],
    examples: ["update --check", "update --yes"],
  },
  "update cli": {
    description: "Install a GitHub release of the CLI.",
    usage: "[--to TAG] [--check] [--yes]",
    options: [
      ["--to TAG", "Select a release such as v0.4.0."],
      ["--check", "Show the download plan."],
      ["--yes", "Apply without prompting."],
    ],
    examples: ["update cli --check"],
  },
  "update image": {
    description: "Prepare a guest image compatible with the installed CLI.",
    usage: "DISTRO [--to vN] [--check] [--yes]",
    options: [
      ["DISTRO", distros.join(", ")],
      ["--to vN", "Select a debian:docker revision."],
      ["--check", "Show the download plan."],
      ["--yes", "Apply without prompting."],
    ],
    examples: [
      "update image alpine --yes",
      "update image debian:docker --to v1 --check",
    ],
  },
  run: {
    description: "Run a command in a fresh guest.",
    usage: "[options] -- <command> [args...]",
    options: [
      ...guestOptions,
      ["--https [NAME:]GUEST_PORT", "Expose a guest service over local HTTPS."],
    ],
    examples: ["run -- uname -a", "run --memory 1GiB -- sh -c 'free -m'"],
  },
  session: {
    description: "Manage reusable guests for Git worktrees.",
    usage: "<command>",
    examples: ["session open", "session exec -- pwd"],
  },
  "session open": {
    description: "Start or reuse the guest for this worktree.",
    usage: "[options]",
    options: guestOptions,
    examples: ["session open --distro alpine"],
  },
  "session exec": {
    description: "Run a command in the active worktree guest.",
    usage: "-- <command> [args...]",
    examples: ["session exec -- ls -la"],
  },
  "session list": {
    description: "List sessions.",
    usage: "[--json]",
    options: [["--json", "Print session details as JSON."]],
    examples: ["session list --json"],
  },
  "session close": {
    description: "Close the current worktree guest or select one by ID.",
    usage: "[id]",
    examples: ["session close"],
  },
  "session prune": {
    description: "Remove sessions whose worktrees are gone.",
    usage: "[--dry-run]",
    options: [["--dry-run", "Preview which sessions would be removed."]],
    examples: ["session prune --dry-run"],
  },
  profile: {
    description: "Inspect project profiles.",
    usage: "<command>",
    examples: ["profile list --json"],
  },
  "profile list": {
    description: "List the profiles available in this project.",
    usage: "--json",
    options: [["--json", "Print profiles as JSON (required)."]],
    examples: ["profile list --json"],
  },
  cache: {
    description: "Inspect or clean the project cache.",
    usage: "<command>",
    examples: ["cache stats"],
  },
  "cache stats": {
    description: "Show retained snapshot sizes and the cache budget.",
    usage: "[--json]",
    options: [["--json", "Print cache statistics as JSON."]],
    examples: ["cache stats --json"],
  },
  "cache clean": {
    description: "Delete retained cache snapshots for this project.",
    examples: ["cache clean"],
  },
  https: {
    description: "Manage local HTTPS access.",
    usage: "<command>",
    examples: ["https enable"],
  },
  "https enable": {
    description: "Set up certificates and trust for local HTTPS.",
    examples: ["https enable"],
  },
  "https disable": {
    description: "Remove local HTTPS trust and keys.",
    examples: ["https disable"],
  },
  "https proxy": {
    description: "Start the local HTTPS listener.",
    usage: "[--port PORT]",
    options: [
      [
        "--port PORT",
        "Listen on this port (macOS 443, Linux 8443 by default).",
      ],
    ],
    examples: ["https proxy --port 8443"],
  },
};

// Only interpret host options before the guest command separator.
export function helpTopic(args: string[]) {
  const end = args.indexOf("--");
  const host = end < 0 ? args : args.slice(0, end);
  if (!host.some((arg) => arg === "-h" || arg === "--help")) return;
  const option = host.findIndex((arg) => arg.startsWith("-"));
  const path = host.slice(0, option);
  // These leaf commands accept one positional argument before --help.
  if (
    path.length === 3 &&
    ((path[0] === "session" && path[1] === "close") ||
      (path[0] === "update" && path[1] === "image"))
  )
    path.pop();
  const topic = path.join(" ");
  if (Object.hasOwn(pages, topic)) return topic;
}

export function formatHelp(
  topic: string,
  stream: NodeJS.WriteStream = process.stdout,
) {
  const page = pages[topic];
  const color =
    stream.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
  const accent = color ? Bun.color("cyan", "ansi-16") : "";
  const bold = color ? "\x1b[1m" : "";
  const reset = color ? "\x1b[0m" : "";
  const title = (value: string) => bold + value + reset;
  const command = ["uncontainer", topic].filter(Boolean).join(" ");
  const lines = [
    title(command),
    page.description,
    "",
    title("Usage"),
    "  " + [command, page.usage].filter(Boolean).join(" "),
  ];
  function section(name: string, rows: Row[]) {
    if (!rows.length) return;
    lines.push("", title(name));
    const width = Math.max(...rows.map(([label]) => Bun.stringWidth(label)));
    for (const [label, description] of rows)
      lines.push(
        "  " +
          accent +
          label +
          reset +
          " ".repeat(width - Bun.stringWidth(label) + 2) +
          description,
      );
  }
  const children: Row[] = [];
  for (const [key, child] of Object.entries(pages)) {
    const parts = key.split(" ");
    const label = parts.pop();
    if (label && parts.join(" ") === topic)
      children.push([label, child.description]);
  }
  section("Commands", children);
  section("Options", page.options ?? []);
  lines.push(
    "",
    title("Examples"),
    ...page.examples.map((example) => "  uncontainer " + example),
  );
  if (children.length)
    lines.push(
      "",
      "Run " + command + " <command> --help for options and examples.",
    );
  return lines.join("\n");
}
