#!/usr/bin/env bash
# Reproducible Python test environment, isolated from the user's global site-packages.
# Inherit the host site packages so the provisioned Torch runtime can be reused locally;
# install the declared helper dependencies and Keras into this temporary virtualenv.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE="$(mktemp -d)"
VENV="$BASE/venv"
LOGS="$BASE/logs"
mkdir -p "$LOGS"
KEEP_PYTHON_TEST_ENV="${KEEP_PYTHON_TEST_ENV:-0}"
trap 'if [[ "$KEEP_PYTHON_TEST_ENV" == "1" ]]; then echo "Preserving Python test environment: $BASE"; else rm -rf "$BASE"; fi' EXIT

if command -v uv >/dev/null 2>&1; then
  UV="$(command -v uv)"
else
  UV=""
fi
if [[ -z "$UV" ]]; then
  echo "test:py requires uv to create an isolated Python test environment" >&2
  exit 2
fi
SYSTEM_PYTHON="$(command -v python3)"
REUSE_VENV="${POLYREPL_TEST_PYTHON_VENV:-}"
# Filtered runs (POLYREPL_TEST_PYTHON_FILTER set, no REUSE_VENV) narrow the suite
# to a single test — the runner's own contract test (PASSO5-P04+) uses this to
# exercise exit-code propagation through a stdlib-only sentinel. The caller
# explicitly accepts responsibility for what the filtered test imports, so the
# runner uses the host interpreter directly to avoid a 60-180s cold-start penalty
# for venv creation + requirements.txt + keras provisioning.
if [[ -n "${POLYREPL_TEST_PYTHON_FILTER:-}" && -z "$REUSE_VENV" ]]; then
  PYTHON="$SYSTEM_PYTHON"
else
  # POLYREPL_TEST_PYTHON_VENV: reuse a pre-provisioned virtualenv instead of
  # creating/installing one per run. Infrastructure-only fast path for offline or
  # constrained hosts (the runner still verifies the required imports).
  if [[ -n "$REUSE_VENV" && -x "$REUSE_VENV/bin/python" ]]; then
    VENV="$REUSE_VENV"
    PYTHON="$VENV/bin/python"
    if "$PYTHON" -c 'import ipykernel, keras, torch' >/dev/null 2>&1; then
      : # deps already present; skip creation and installation
    else
      "$UV" pip install --python "$PYTHON" --requirements "$ROOT/src/python/requirements.txt" "keras>=3.8,<4" "numpy>=1.26,<2.5"
      if ! "$PYTHON" -c 'import torch' >/dev/null 2>&1;
      then "$UV" pip install --python "$PYTHON" --extra-index-url https://download.pytorch.org/whl/cpu 'torch>=2.8,<3'
      fi
    fi
  else
    "$UV" venv --system-site-packages --python "$SYSTEM_PYTHON" "$VENV"
    PYTHON="$VENV/bin/python"

    # The learning autoencoder tests exercise real offline training and inference, while explicitly
    # testing the degraded path with mocks. Keep Keras out of runtime requirements, but install it here.
    "$UV" pip install --python "$PYTHON" --requirements "$ROOT/src/python/requirements.txt" "keras>=3.8,<4" "numpy>=1.26,<2.5"
    if ! "$PYTHON" -c 'import torch' >/dev/null 2>&1; then
      # GitHub-hosted runners do not ship Torch. Use the CPU-only wheel rather than the CUDA bundle.
      "$UV" pip install --python "$PYTHON" --extra-index-url https://download.pytorch.org/whl/cpu 'torch>=2.8,<3'
    fi
  fi
  KERAS_BACKEND=torch "$PYTHON" -c 'import keras, torch; assert keras.backend.backend() == "torch"' || {
    echo "test:py could not initialise Keras with the required Torch backend" >&2
    exit 2
  }
fi

mapfile -t TESTS < <({ find "$ROOT/tests/unit/python" -type f -name '*.test.py'; find "$ROOT/tests/unit" -maxdepth 1 -type f -name 'python*.test.py'; } | sort -u)
# Narrow, deterministic filter for the negative-path runner contract test. Matching is by
# basename so the test can create a sentinel under any cwd-independent test root.
if [[ -n "${POLYREPL_TEST_PYTHON_FILTER:-}" ]]; then
  FILTERED_TESTS=()
  for test_path in "${TESTS[@]}"; do
    if [[ "$(basename "$test_path")" == "$POLYREPL_TEST_PYTHON_FILTER" ]]; then
      FILTERED_TESTS+=("$test_path")
    fi
  done
  if [[ ${#FILTERED_TESTS[@]} -eq 0 ]]; then
    echo "test:py filter matched zero files: ${POLYREPL_TEST_PYTHON_FILTER}" >&2
    exit 3
  fi
  TESTS=("${FILTERED_TESTS[@]}")
fi
export POLYREPL_TEST_PYTHON="$PYTHON"
export KERAS_BACKEND=torch
# Keep bytecode out of the source tree (parity with vitest.config.ts env).
export PYTHONDONTWRITEBYTECODE=1
# Make direct imports of modules under src/python work in every standalone test process.
export PYTHONPATH="$ROOT/src/python${PYTHONPATH:+:$PYTHONPATH}"
# RNF-2011 (runner): parallel jobs are configurable because some batteries spawn
# cold imports (framework auto-register, Keras/Torch) whose CPU-bound startup can
# exceed their own 15s subprocess budget when 4 run at once on a slow host. CI keeps
# the default; constrained hosts can lower it: POLYREPL_TEST_PY_JOBS=2 bun run test:py
JOBS="${POLYREPL_TEST_PY_JOBS:-4}"
printf '%s\n' "${TESTS[@]}" | xargs -P "$JOBS" -I{} sh -c '"$1" "$2" >"$3/$(echo "$2" | sed "s#^$4/##; s#/#_#g").log" 2>&1 || { echo "FAIL: ${2#$4/}" >>"$3/FAILED"; }' _ "$PYTHON" {} "$LOGS" "$ROOT"
if [[ -f "$LOGS/FAILED" ]]; then
  cat "$LOGS/FAILED" >&2
  while IFS= read -r failed; do
    failed_path="${failed#FAIL: }"
    logfile="$LOGS/$(echo "$failed_path" | sed 's#/#_#g').log"
    [[ -f "$logfile" ]] && { echo "===== $failed_path ====="; cat "$logfile"; }
  done < "$LOGS/FAILED"
  exit 1
fi
printf 'Python tests passed: %s files\n' "${#TESTS[@]}"
