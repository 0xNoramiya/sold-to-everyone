#!/usr/bin/env bash
# Gets the Meteora and Metaplex programs that the tests run against.
#   sdk     the ones Meteora tests its own SDK with, pinned to one commit
#   devnet  whatever is deployed on devnet today
set -euo pipefail
cd "$(dirname "$0")/../tests/fixtures"
commit=42920c530d0eccf727f7f25a882120691478a549
source="https://raw.githubusercontent.com/MeteoraAg/dynamic-bonding-curve-sdk/$commit/packages/dynamic-bonding-curve/tests/fixtures"
rpc="${S2E_RPC:-https://api.devnet.solana.com}"
mkdir -p sdk devnet

fetch() { curl -fsSL "$source/$1" -o "sdk/$2.so"; }
dump() { solana program dump -u "$rpc" "$1" "devnet/$2.so" >/dev/null; }

fetch dynamic_bonding_curve.so dbc & jobs+=($!)
fetch cp_amm.so damm_v2 & jobs+=($!)
fetch metaplex.so metaplex & jobs+=($!)
dump dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN dbc & jobs+=($!)
dump cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG damm_v2 & jobs+=($!)
dump metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s metaplex & jobs+=($!)
for job in "${jobs[@]}"; do wait "$job"; done

sha256sum --check --quiet sdk.sha256
echo "SDK binaries match the pinned hashes. Devnet has:"
sha256sum devnet/*.so
