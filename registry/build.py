"""Build the static registry from published GitHub releases using gh."""
import base64
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "dist/v1"
REPO = "iddar/uncontainer"


def gh(*args):
    return subprocess.check_output(["gh", *args])


def write(name, value):
    path = ROOT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2) + "\n")


def asset(release, name):
    entry = next(a for a in release["assets"] if a["name"] == name)
    digest = entry["digest"]
    if not re.fullmatch("sha256:[a-f0-9]{64}", digest) or entry["size"] <= 0:
        raise ValueError(f"Invalid release asset: {name}")
    return dict(url=entry["browser_download_url"], size=entry["size"], sha256=digest[7:])


def published(release):
    return release["published_at"][:10]


def build():
    latest = json.loads(gh("api", f"repos/{REPO}/releases/latest"))["tag_name"]
    releases = json.loads(gh("api", "--paginate", "--slurp", f"repos/{REPO}/releases?per_page=100"))
    images = []
    stable = None
    versions = []
    for page in releases:
        for release in page:
            if release["draft"] or release["prerelease"]:
                continue
            tag = release["tag_name"]
            if re.fullmatch(r"v\d+\.\d+\.\d+", tag):
                lock = json.loads(base64.b64decode(gh("api", f"repos/{REPO}/contents/release/sources.json?ref={tag}", "--jq", ".content")))
                targets = {target: asset(release, f"uncontainer-{target}.tar.gz")
                           for target in ("darwin-arm64", "linux-arm64")}
                cli = dict(version=tag, published=published(release), unkernelVersion=lock["unkernelVersion"], targets=targets)
                versions.append(tag)
                write(f"cli/{tag}.json", cli)
                if tag == latest:
                    stable = cli
            elif match := re.fullmatch(r"image-debian-docker-v([1-9]\d*)", tag):
                m = json.loads(gh("release", "download", tag, "-R", REPO, "-p", "debian-docker.json", "-O", "-"))
                image = asset(release, "debian-docker.erofs")
                if (m["variant"], m["version"], m["file"], m["sha256"], m["size"]) != (
                    "debian:docker", match[1], "debian-docker.erofs", image["sha256"], image["size"]
                ):
                    raise ValueError(f"Image manifest mismatch for {tag}")
                images.append(dict(version=m["version"], published=published(release), unkernelVersion=m["unkernelVersion"], **image))
    if not stable:
        raise ValueError("Stable CLI release missing")
    write("index.json", {
        "schema": 1,
        "cli": {"stable": "/v1/cli/stable.json", "releases": {tag: f"/v1/cli/{tag}.json" for tag in versions}},
        "images": {"debian:docker": "/v1/images/debian-docker.json"},
    })
    # The landing page at / comes from registry/page.mjs; bare /v1 still lands on the index.
    (ROOT.parent / "_redirects").write_text("/v1 /v1/index.json 302\n/v1/ /v1/index.json 302\n")
    write("cli/stable.json", stable)
    write("images/debian-docker.json", sorted(images, key=lambda m: int(m["version"]), reverse=True))


if __name__ == "__main__":
    build()
