#!/usr/bin/env bash
# Deploys a verifiable build, and checks that the chain holds exactly that.
#   scripts/deploy.sh <rpc url> <deployer keypair> <program keypair>
# It asks the chain which chain it is, and refuses mainnet whatever the address looks like.
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# = 3 ] || { echo "Usage: scripts/deploy.sh <rpc url> <deployer keypair> <program keypair>"; exit 1; }
rpc=$1 deployer=$2 program=$3

[ "$(solana genesis-hash -u "$rpc")" != 5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d ] || { echo "This is mainnet. Read MAINNET.md."; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit first. A build of a dirty tree cannot be checked by anybody."; exit 1; }

# From a clean clone, so only what is committed counts. Docs do not change a program, so a build is
# kept under the hash of everything that does.
inputs=$(git rev-parse HEAD:programs HEAD:idls HEAD:Cargo.toml HEAD:Cargo.lock HEAD:rust-toolchain.toml | sha256sum | cut -c1-16)
build=${S2E_BUILDS:-$HOME/.cache/sold-to-everyone}/$inputs
so=$build/target/deploy/sold_to_everyone.so
if [ ! -f "$so" ]; then
    mkdir -p "$(dirname "$build")"
    git clone -q . "$build"
    (cd "$build" && solana-verify build --arch v3 --library-name sold_to_everyone)
fi
built=$(solana-verify get-executable-hash "$so")
id=$(solana address -k "$program")
echo "Commit  $(git rev-parse HEAD)"
echo "Build   $build"
echo "Program $id"
echo "Hash    $built"
echo "Size    $(stat -c %s "$so") bytes, $(solana rent "$(($(stat -c %s "$so") + 45))" -u "$rpc" | grep -i minimum)"
echo "Balance $(solana balance -u "$rpc" -k "$deployer")"

solana program deploy "$so" --program-id "$program" -u "$rpc" -k "$deployer" --upgrade-authority "$deployer" --commitment finalized
live=$(solana-verify get-program-hash -u "$rpc" "$id")
[ "$live" = "$built" ] || { echo "The chain holds $live, which is not what was built."; exit 1; }
echo "The chain holds exactly this build."
