"""Print the dated CHANGELOG.md entry matching a release tag."""
import re
import sys
from pathlib import Path

tag, = sys.argv[1:]
if not re.fullmatch(r"v(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", tag):
    sys.exit(f"Expected a vMAJOR.MINOR.PATCH release tag, got {tag!r}")

changelog = (Path(__file__).resolve().parents[1] / "CHANGELOG.md").read_text()
sections = re.split(r"^## ", changelog, flags=re.MULTILINE)[1:]
heading = re.compile(re.escape(tag[1:]) + r" - \d{4}-\d{2}-\d{2}")
entries = []
for section in sections:
    title, _, body = section.partition("\n")
    if heading.fullmatch(title):
        entries.append(body.strip())

if len(entries) != 1 or not re.search(r"^- \S", entries[0], flags=re.MULTILINE):
    sys.exit(f"Expected one dated CHANGELOG.md entry with release notes for {tag}")
print(entries[0])
