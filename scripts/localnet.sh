#!/usr/bin/env bash
# A private chain with this program and Meteora's on it. Ctrl-C stops it.
#   scripts/localnet.sh [ledger folder]      S2E_BINARIES=sdk|devnet picks Meteora's version
set -euo pipefail
cd "$(dirname "$0")/.."
fixtures="tests/fixtures/${S2E_BINARIES:-devnet}"
ledger="${1:-test-ledger}"
upgrade_authority="${S2E_UPGRADE_AUTHORITY:-none}"

# Accounts the migration expects: Meteora's config, and SOL for its pool authority.
accounts="$ledger-accounts"
mkdir -p "$accounts"
cp tests/fixtures/damm_customizable_config.json "$accounts/config.json"
cat > "$accounts/authority.json" <<'JSON'
{ "pubkey": "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM", "account": { "lamports": 10000000000, "data": ["", "base64"],
  "owner": "11111111111111111111111111111111", "executable": false, "rentEpoch": 0, "space": 0 } }
JSON

# 16 ticks make a slot of 100 ms, so tests do not wait for the clock. Without a larger limit the
# validator forgets transactions after a few minutes. This one costs up to about 3 GB of disk.
exec solana-test-validator --reset --quiet --ticks-per-slot 16 --limit-ledger-size 1000000 --ledger "$ledger" \
    --upgradeable-program ATkEztJrUo2dMYDFUA72FdVPvNcsq5ffUUcQaG7fHYir target/deploy/sold_to_everyone.so "$upgrade_authority" \
    --bpf-program dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN "$fixtures/dbc.so" \
    --bpf-program cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG "$fixtures/damm_v2.so" \
    --bpf-program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s "$fixtures/metaplex.so" \
    --account-dir "$accounts"
