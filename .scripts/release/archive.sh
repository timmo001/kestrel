#!/usr/bin/env bash
# Makes the kestrel-nvr archive for this machine's architecture: the server
# and the `kestrel` command, with mise's pinned Bun, go2rtc, yt-dlp and
# Node.js, the built web client and the detector, so it runs where none of
# them is installed. mise and aqua put its `bin/` on the path; the Linux
# packages and container images unpack its `lib/kestrel-nvr` under
# /opt/kestrel-nvr.
#
#   kestrel-nvr-<version>-linux-<arch>/
#     bin/kestrel -> ../lib/kestrel-nvr/Resources/app/kestrel
#     lib/kestrel-nvr/bin/bun
#     lib/kestrel-nvr/Resources/app/
#       kestrel, LICENSE, cli/, web/, go2rtc/, yt-dlp/, node/, detect/
#
# The packages, the images and timmo001/home-assistant-apps use these paths,
# so they stay as they are. Run it after `bun install` and set-version.sh.
#
# Usage: archive.sh <version> <output folder>
set -euo pipefail
# Stop inside $( … ) too, so a missing tool stops the build
shopt -s inherit_errexit

version="$1"
mkdir -p "$2"
out="$(realpath "$2")"
root="$(cd "$(dirname "$0")/../.." && pwd)"
here="$root/.scripts/release"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ "$(uname -s)" != Linux ]; then
  echo "kestrel-nvr archives are only made on Linux" >&2
  exit 1
fi

case "$(uname -m)" in
  x86_64) arch=x86_64 ;;
  aarch64 | arm64) arch=aarch64 ;;
  *)
    echo "No kestrel-nvr archive for $(uname -m)" >&2
    exit 1
    ;;
esac

name="kestrel-nvr-$version-linux-$arch"
bundle="$work/$name/lib/kestrel-nvr"
app="$bundle/Resources/app"

# The repository's own pins, whatever folder this runs from
tool() {
  (cd "$root" && mise "$1" "$2")
}

mkdir -p "$work/$name/bin" "$bundle/bin" "$app/cli" "$app/go2rtc" \
  "$app/yt-dlp" "$app/node" "$app/detect"

install -m 755 "$(tool which bun)" "$bundle/bin/bun"
bun="$bundle/bin/bun"

install -m 755 "$(tool which go2rtc)" "$app/go2rtc/go2rtc"
install -m 644 "$here/licenses/go2rtc.LICENSE" "$app/go2rtc/LICENSE"

# Node.js runs the detector, and the JavaScript yt-dlp needs for some sites
install -m 755 "$(tool which node)" "$app/node/node"
install -m 644 "$(tool where node)/LICENSE" "$app/node/LICENSE"

# yt-dlp's unpacked build: the program beside the _internal folder it runs
# from, which starts in a fraction of the single-file build's time
yt_dlp="$(tool which yt-dlp)"
install -m 755 "$yt_dlp" "$app/yt-dlp/yt-dlp"

if [ -d "$(dirname "$yt_dlp")/_internal" ]; then
  cp -R "$(dirname "$yt_dlp")/_internal" "$app/yt-dlp/_internal"
elif [ -n "${CI-}" ]; then
  echo "mise's yt-dlp has no _internal folder; it should be the unpacked build" >&2
  exit 1
else
  echo "mise's yt-dlp has no _internal folder, so this archive has the single-file build" >&2
fi

install -m 644 "$here/licenses/yt-dlp.LICENSE" "$app/yt-dlp/LICENSE"
install -m 644 "$here/licenses/yt-dlp.THIRD_PARTY_LICENSES" \
  "$app/yt-dlp/THIRD_PARTY_LICENSES"

(cd "$root" && "$bun" run --filter @timmo001/kestrel-web build)
cp -R "$root/packages/web/dist" "$app/web"

# The CLI with the server in it, one script for the archive's Bun, and the
# detector, one script with nothing native in it for Node.js
"$bun" build "$root/packages/cli/src/cli.ts" \
  --target=bun --minify --outfile="$app/cli/kestrel.js"
"$bun" build "$root/packages/detect/src/main.ts" \
  --target=node --minify --outfile="$app/detect/detect.js"

install -m 755 "$here/kestrel" "$app/kestrel"
install -m 644 "$here/bunfig.toml" "$app/cli/bunfig.toml"
install -m 644 "$root/LICENSE" "$app/LICENSE"

# The command is the archive's own, by a link, as it finds the rest from
# where it really is
ln -s ../lib/kestrel-nvr/Resources/app/kestrel "$work/$name/bin/kestrel"

tar -czf "$out/$name.tar.gz" --owner=0 --group=0 --numeric-owner \
  -C "$work" "$name"

echo "Made $out/$name.tar.gz"
