#!/usr/bin/env bash
# Builds the program, its IDL and the generated client. The two cargo builds use separate
# target folders, so they can run at the same time.
set -euo pipefail
cd "$(dirname "$0")/.."
anchor="${ANCHOR:-anchor}"
jobs="${CARGO_BUILD_JOBS:-4}"

# Version 3 is the only bytecode that devnet and mainnet still accept from new programs. The tool
# makes version 0 unless told otherwise, and that only fails at the very end of a deploy.
CARGO_BUILD_JOBS=$jobs cargo-build-sbf --arch v3 --manifest-path programs/sold_to_everyone/Cargo.toml & sbf=$!
CARGO_BUILD_JOBS=$jobs CARGO_TARGET_DIR=target/idl-build "$anchor" idl build -p sold_to_everyone -o idls/sold_to_everyone.json & idl=$!
wait $sbf
wait $idl
pnpm run generate
pnpm run build
