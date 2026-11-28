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


DESCRIPTIONS = {
    "debian": "Base Debian ARM64 guest for glibc-based Linux tools.",
    "alpine": "Small Alpine ARM64 guest with musl and BusyBox.",
    "debian:docker": "Debian ARM64 guest with Docker Engine and Docker Compose preinstalled.",
}


def image_metadata(release, file, name):
    entry = next(a for a in release["assets"] if a["name"] == file)
    return dict(name=name, description=DESCRIPTIONS[name], architecture="arm64",
                format="erofs", file=file, assetCreatedAt=entry["created_at"],
                published=published(release), publishedAt=release["published_at"],
                releaseUrl=release["html_url"], **asset(release, file))


def distro_images(kernel):
    repo = "pithings/unkernel"
    tag = f"v{kernel}"
    release = json.loads(gh("api", f"repos/{repo}/releases/tags/{tag}"))
    index = json.loads(gh("release", "download", tag, "-R", repo, "-p", "distros.json", "-O", "-"))
    for entry in index["distros"]:
        name = entry["name"]
        if name not in ("debian", "alpine"):
            continue
        image = image_metadata(release, entry["file"], name)
        match = re.fullmatch(re.escape(name) + r"-(\d+(?:\.\d+)+)-[0-9a-f]+", entry["image"])
        if not match or (image["file"], image["size"], image["sha256"]) != (
            name + ".erofs", entry["size"], entry["sha256"]
        ):
            raise ValueError(f"Unexpected {name} image metadata in {repo}@{tag}")
        yield dict(**image, version=match[1], unkernelVersion=kernel,
                   imageId=entry["image"], abi=index["abi"], base=index["base"])


def published(release):
    return release["published_at"][:10]


def build():
    latest = json.loads(gh("api", f"repos/{REPO}/releases/latest"))["tag_name"]
    releases = json.loads(gh("api", "--paginate", "--slurp", f"repos/{REPO}/releases?per_page=100"))
    images = {name: [] for name in DESCRIPTIONS}
    kernels = set()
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
                kernels.add(cli["unkernelVersion"])
                versions.append(tag)
                write(f"cli/{tag}.json", cli)
                if tag == latest:
                    stable = cli
            elif match := re.fullmatch(r"image-debian-docker-v([1-9]\d*)", tag):
                m = json.loads(gh("release", "download", tag, "-R", REPO, "-p", "debian-docker.json", "-O", "-"))
                image = image_metadata(release, "debian-docker.erofs", "debian:docker")
                if (m["variant"], m["version"], m["file"], m["sha256"], m["size"]) != (
                    "debian:docker", match[1], "debian-docker.erofs", image["sha256"], image["size"]
                ):
                    raise ValueError(f"Image manifest mismatch for {tag}")
                images["debian:docker"].append(dict(version=m["version"], unkernelVersion=m["unkernelVersion"],
                                                    dockerVersion=m["dockerVersion"], composeVersion=m["composeVersion"], **image))
    if not stable:
        raise ValueError("Stable CLI release missing")
    for kernel in sorted(kernels):
        for entry in distro_images(kernel):
            images[entry["name"]].append(entry)
    paths = {name: "/v1/images/" + name.replace(":", "-") + ".json" for name in images}
    for name, entries in images.items():
        key = (lambda e: int(e["version"])) if name == "debian:docker" else (lambda e: e["publishedAt"])
        write(paths[name].removeprefix("/v1/"), sorted(entries, key=key, reverse=True))
    write("index.json", {
        "schema": 1,
        "cli": {"stable": "/v1/cli/stable.json", "releases": {tag: f"/v1/cli/{tag}.json" for tag in versions}},
        "images": paths,
    })
    # The landing page at / comes from registry/page.mjs; bare /v1 still lands on the index.
    (ROOT.parent / "_redirects").write_text("/v1 /v1/index.json 302\n/v1/ /v1/index.json 302\n")
    write("cli/stable.json", stable)


if __name__ == "__main__":
    build()
