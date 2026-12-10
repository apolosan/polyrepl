#!/usr/bin/env bash
# Install/use E2E for pi, Claude Code and OpenCode in virgin containers.
# Usage: [POLYREPL_E2E_ENGINE=docker|podman] bash e2e/install/run.sh [--skip-build] [pi] [claude] [opencode]
set -euo pipefail
ENGINE=${POLYREPL_E2E_ENGINE:-docker}
cd "$(dirname "$0")/../.."

AGENTS=()
SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    pi|claude|opencode) AGENTS+=("$arg") ;;
    -h|--help) sed -n '2,3p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done
if [ ${#AGENTS[@]} -eq 0 ]; then AGENTS=(pi claude opencode); fi

if [ "$SKIP_BUILD" -eq 0 ]; then
  echo "== build dist + plugin bundles"
  bun run build
  bun run build:claude-plugin
  bun run build:opencode-plugin
fi

ART=e2e/install/.artifacts
rm -rf "$ART"
mkdir -p "$ART/marketplace/.claude-plugin"

echo "== npm pack (the exact tarball a publish would upload)"
TARBALL=$(npm pack --silent | tail -1)
[ -f "$TARBALL" ] || TARBALL=$(ls -t ./*.tgz | head -1)
if ! tar tzf "$TARBALL" | grep -qx 'package/dist/index.js'; then
  echo "FATAL: $TARBALL has no package/dist/index.js — the pi entry point would be missing (RF-PKG-01)" >&2
  exit 1
fi
mv "$TARBALL" "$ART/polyrepl.tgz"

cp -R plugin "$ART/plugin"
cp -R plugin-opencode "$ART/plugin-opencode"
cp .claude-plugin/marketplace.json "$ART/marketplace/.claude-plugin/"
cp -R plugin "$ART/marketplace/plugin"

FAILED=()
for agent in "${AGENTS[@]}"; do
  echo "== [$agent] $ENGINE build"
  "$ENGINE" build --progress=plain -t "polyrepl-e2e:$agent" --build-arg "AGENT=$agent" -f e2e/install/Dockerfile e2e/install
  echo "== [$agent] $ENGINE run"
  if "$ENGINE" run --rm "polyrepl-e2e:$agent"; then
    echo "== [$agent] PASS"
  else
    echo "== [$agent] FAIL"
    FAILED+=("$agent")
  fi
done

if [ ${#FAILED[@]} -ne 0 ]; then
  echo
  echo "FAILED hosts: ${FAILED[*]}"
  exit 1
fi
echo
echo "all selected hosts passed: ${AGENTS[*]}"
