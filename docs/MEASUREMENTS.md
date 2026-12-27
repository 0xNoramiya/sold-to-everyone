# Measurements

Written by `tests/costs.test.ts`. Do not edit by hand. Run `S2E_WRITE_DOCS=1 pnpm vitest run tests/costs.test.ts`.

These are LiteSVM runs against the binaries dumped from devnet, with a lot of 512 pieces, the most a lot can have.
The cost is what the payer's balance went down by: rent, plus the 5,000 lamport fee for each signature. It leaves out priority fees.

| Step | Bytes, of 1,232 | Compute units | Limit we ask for | Cost in SOL |
| --- | ---: | ---: | ---: | ---: |
| commit | 443 | 13,403 | 25,000 | 0.002220 |
| draw | 285 | 6,658 | 20,000 | 0.000005 |
| open previews, 1 of 5 | 918 | 14,267 | 40,000 | 0.000005 |
| open previews, 2 of 5 | 918 | 14,276 | 40,000 | 0.000005 |
| open previews, 3 of 5 | 918 | 14,291 | 40,000 | 0.000005 |
| open previews, 4 of 5 | 918 | 14,303 | 40,000 | 0.000005 |
| open previews, 5 of 5 | 918 | 14,309 | 40,000 | 0.000005 |
| create config | 671 | 30,444 | 60,000 | 0.003038 |
| create pool and open bidding | 905 | 120,587 | 200,000 | 0.015374 |
| first bid | 677 | 46,891 | 80,000 | 0.000759 |
| sell back | 603 | 31,612 | 80,000 | 0.000005 |
| last bid | 603 | 36,340 | 80,000 | 0.000005 |
| publish key and collect raise | 700 | 292,462 | 400,000 | 0.000759 |
| collect bidding fees | 765 | 74,587 | 120,000 | 0.000759 |
| migrate | 1141 | 145,530 | 230,000 | 0.008379 |
| collect pool fees | 799 | 58,204 | 120,000 | 0.000759 |
| declare default | 726 | 71,806 | 120,000 | 0.001514 |
| claim refund | 532 | 22,179 | 45,000 | 0.000005 |
