#!/bin/sh
set -eu

install_uncontainer() {
  case "$(uname -s)/$(uname -m)" in
    Darwin/arm64) target=darwin-arm64 ;;
    Linux/aarch64|Linux/arm64)
      if ! getconf GNU_LIBC_VERSION >/dev/null 2>&1; then
        echo "The Linux ARM64 binary requires glibc." >&2
        return 1
      fi
      target=linux-arm64 ;;
    *) echo "Supported hosts: macOS ARM64 and Linux ARM64 with glibc." >&2; return 1 ;;
  esac

  bin_dir=${UNCONTAINER_INSTALL_DIR:-"$HOME/.local/bin"}
  base=https://github.com/iddar/uncontainer/releases/latest/download
  archive="uncontainer-$target.tar.gz"
  tmp=$(mktemp -d)
  staged=''
  trap 'rm -rf "$tmp"; if [ -n "$staged" ]; then rm -f "$staged"; fi' EXIT
  trap 'exit 1' HUP INT TERM

  curl -fsSL --retry 3 "$base/SHA256SUMS" -o "$tmp/SHA256SUMS"
  curl -fsSL --retry 3 "$base/$archive" -o "$tmp/$archive"
  (
    cd "$tmp"
    awk -v file="$archive" '$2 == file {print; n++} END {exit n != 1}' SHA256SUMS > selected
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum -c selected
    else
      shasum -a 256 -c selected
    fi
  )

  mkdir -p "$bin_dir"
  staged=$(mktemp "$bin_dir/.uncontainer.XXXXXXXX")
  tar -xzOf "$tmp/$archive" "uncontainer-$target/uncontainer" > "$staged"
  chmod 755 "$staged"
  "$staged" --help >/dev/null
  mv -f "$staged" "$bin_dir/uncontainer"
  staged=''
  echo "Installed $bin_dir/uncontainer"
  case ":${PATH:-}:" in
    *":$bin_dir:"*) ;;
    *) echo "Add $bin_dir to your PATH to run uncontainer." ;;
  esac
}

install_uncontainer
