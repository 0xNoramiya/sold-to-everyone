#!/usr/bin/env bash
# Deploys a verifiable build, and checks that the chain holds exactly that.
#   scripts/deploy.sh <rpc url> <deployer keypair> <program keypair>
# It asks the chain which chain it is, and refuses mainnet whatever the address looks like.
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# = 3 ] || { echo "Usage: scripts/deploy.sh <rpc url> <deployer keypair> <program keypair>"; exit 1; }
rpc=$1 deployer=$2 program=$3
so=target/deploy/sold_to_everyone.so

[ "$(solana genesis-hash -u "$rpc")" != 5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d ] || { echo "This is mainnet. Read MAINNET.md."; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit first. A build of a dirty tree cannot be checked by anybody."; exit 1; }

solana-verify build --library-name sold_to_everyone
built=$(solana-verify get-executable-hash "$so")
id=$(solana address -k "$program")
echo "Commit  $(git rev-parse HEAD)"
echo "Program $id"
echo "Hash    $built"
echo "Size    $(stat -c %s "$so") bytes, $(solana rent "$(($(stat -c %s "$so") + 45))" -u "$rpc" | tail -1)"
echo "Balance $(solana balance -u "$rpc" -k "$deployer")"

solana program deploy "$so" --program-id "$program" -u "$rpc" -k "$deployer" --upgrade-authority "$deployer" --commitment finalized
live=$(solana-verify get-program-hash -u "$rpc" "$id")
[ "$live" = "$built" ] || { echo "The chain holds $live, which is not what was built."; exit 1; }
echo "The chain holds exactly this build."
