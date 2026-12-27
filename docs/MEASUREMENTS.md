# Measurements

Written by `tests/costs.test.ts`. Do not edit by hand. Run `S2E_WRITE_DOCS=1 pnpm vitest run tests/costs.test.ts`.

These are LiteSVM runs against the binaries dumped from devnet, with a lot of 512 pieces, the most a lot can have.
The cost is what the payer's balance went down by: rent, plus the 5,000 lamport fee for each signature. It leaves out priority fees.

| Step | Bytes, of 1,232 | Compute units | Limit we ask for | Cost in SOL |
| --- | ---: | ---: | ---: | ---: |
| commit | 475 | 10,505 | 25,000 | 0.002220 |
| draw | 285 | 6,714 | 20,000 | 0.000005 |
| open previews, 1 of 5 | 918 | 14,264 | 40,000 | 0.000005 |
| open previews, 2 of 5 | 918 | 14,273 | 40,000 | 0.000005 |
| open previews, 3 of 5 | 918 | 14,283 | 40,000 | 0.000005 |
| open previews, 4 of 5 | 918 | 14,297 | 40,000 | 0.000005 |
| open previews, 5 of 5 | 918 | 14,305 | 40,000 | 0.000005 |
| create config | 671 | 30,444 | 60,000 | 0.003038 |
| create pool and open bidding | 905 | 125,001 | 200,000 | 0.015374 |
| first bid | 677 | 46,891 | 80,000 | 0.000759 |
| sell back | 603 | 31,612 | 80,000 | 0.000005 |
| last bid | 603 | 36,340 | 80,000 | 0.000005 |
| publish key and collect raise | 700 | 289,426 | 400,000 | 0.000759 |
| collect bidding fees | 765 | 70,040 | 120,000 | 0.000759 |
| migrate | 1141 | 142,530 | 230,000 | 0.008379 |
| collect pool fees | 799 | 58,153 | 120,000 | 0.000759 |
| declare default | 726 | 70,253 | 120,000 | 0.001514 |
| claim refund | 532 | 20,657 | 45,000 | 0.000005 |

## What public RPCs allow

Read from the `x-ratelimit-method-limit` header of `https://api.devnet.solana.com` on 27 December 2026. The window is ten seconds, and refused calls count too.

| Call | Per ten seconds |
| --- | ---: |
| `getSignatureStatuses`, `getSignaturesForAddress`, `getTransaction`, `getProgramAccounts` | 10 |
| `sendTransaction` | 20 |
| `getAccountInfo`, `getMultipleAccounts`, `getBlockHeight` | 50 |
| `getLatestBlockhash` | 100 |
| `simulateTransaction`, `getTokenAccountBalance` | 150 |
| `getTokenLargestAccounts` | 0, always refused |

`packages/client/src/rpc.ts` keeps a little under these. A site with visitors needs an RPC of its own for its server, because all of them share the server's address.
