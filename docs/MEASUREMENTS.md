# Measurements

The table is written by `tests/costs.test.ts`. Do not edit it by hand. Run `S2E_WRITE_DOCS=1 pnpm vitest run tests/costs.test.ts`.

These are LiteSVM runs against the binaries dumped from devnet, with a lot of 512 pieces, the most a lot can have.
The cost is what the payer's balance went down by: rent, plus the 5,000 lamport fee for each signature. It leaves out priority fees.

| Step | Bytes, of 1,232 | Compute units | Limit we ask for | Cost in SOL |
| --- | ---: | ---: | ---: | ---: |
| commit | 475 | 10,505 | 60,000 | 0.002220 |
| draw | 285 | 6,714 | 40,000 | 0.000005 |
| open previews, 1 of 5 | 918 | 14,262 | 50,000 | 0.000005 |
| open previews, 2 of 5 | 918 | 14,273 | 50,000 | 0.000005 |
| open previews, 3 of 5 | 918 | 14,283 | 50,000 | 0.000005 |
| open previews, 4 of 5 | 918 | 14,296 | 50,000 | 0.000005 |
| open previews, 5 of 5 | 918 | 14,310 | 50,000 | 0.000005 |
| create config | 671 | 30,444 | 70,000 | 0.003038 |
| create pool and open bidding | 905 | 117,501 | 220,000 | 0.015374 |
| first bid | 677 | 46,891 | 110,000 | 0.000759 |
| sell back | 603 | 31,612 | 110,000 | 0.000005 |
| last bid | 603 | 36,340 | 110,000 | 0.000005 |
| publish key and collect raise | 700 | 304,426 | 400,000 | 0.000759 |
| collect bidding fees | 765 | 91,040 | 150,000 | 0.000759 |
| migrate | 1141 | 132,030 | 230,000 | 0.008379 |
| collect pool fees | 799 | 70,153 | 150,000 | 0.000759 |
| declare default | 726 | 71,753 | 180,000 | 0.001514 |
| claim refund | 532 | 26,657 | 80,000 | 0.000005 |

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
