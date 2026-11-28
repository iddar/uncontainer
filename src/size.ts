const units = new Map([
  ["B", 1],
  ["KiB", 2 ** 10],
  ["MiB", 2 ** 20],
  ["GiB", 2 ** 30],
]);

export function parseSizeBytes(value: unknown) {
  if (typeof value !== "string") return;
  const match = /^(\d+)(B|KiB|MiB|GiB)$/.exec(value);
  if (!match) return;
  const bytes = Number(match[1]) * units.get(match[2])!;
  if (Number.isSafeInteger(bytes)) return bytes;
}
