# Plan

What we are building, in what order, and what we learned on the way. Proof that something works goes in `LAUNCH.md`, not here.

## The idea

A creator locks up a finished work and sets a reserve. People bid by buying the lot's coin on a Meteora bonding curve. When the reserve is met, the only way for the creator to be paid is to publish the key. Then the work is free for everybody.

## Who holds what

| Thing | Held by | Why |
| --- | --- | --- |
| Creator role on the curve | the Lot account | The raise and the fees can only leave through our program |
| Liquidity position after migration | the Lot account | Pool fees follow the same rule, forever |
| Partner role on the config | the House account | Nothing can spend from it, so nobody has a side door |
| Payout address | written in the Lot when it is created | Whoever calls a payout, the money goes to the same place |
| Master key | the creator, until they publish it | Never sent to a server |

No instruction hands the creator role to anyone else. The program has no admin key and no pause.

## Steps

1. [x] Program: ten instructions, checked against Meteora's pinned IDLs.
2. [x] Client: generated from our IDL, plus one function per thing a person can do.
3. [x] Sealer core: pack, split, encrypt, roots, proofs, previews.
4. [x] Tests from the brief: lifecycle, money rules, one test per config field, attacks, random sequences.
5. [x] Sealer command line tool.
6. [x] Verifier: library, command line tool and a page that runs from a file.
7. [x] Docs: format, security review, mainnet gaps, readme.
8. [x] Website: the room, lot page, practice lot, consign, verify, how it works.
9. [x] Browser tests on a local validator: phone, desktop, Firefox, and WebKit as an iPhone.
10. [x] Devnet: deploy, one sale, one default with refunds.
11. [ ] Lot 001: secret scan, licence check and seal were done on 27 December 2026. The website has changed since, so it needs a new seal before it opens. The owner wants to wait.
12. [x] Video and post drafts.

## Things that need a yes from the owner

Given on 27 December 2026:

- Funding the devnet deployer. The faucet wants a browser login.
- Permanent Arweave uploads, for Lot 001 and for what visitors sell. See below.
- Pushing this repo to a public place, and putting the site on a public URL.

Still open:

- Mainnet. Asked on 30 December 2026, and the answer was to stay on devnet.
- Opening Lot 001. The answer on 27 December 2026 was to wait.
- Revoking the upgrade authority. It cannot be undone. Asked on 27 December 2026, and the answer was to keep it for now.
- Making the website's repo public after Lot 001 sells.

## What differed from the brief

- **Compute limits have to fit unlucky lots.** Finding a program address takes a random number of tries at 1,500 units each. Our first limits had room for about ten in `create_lot`, so one lot in a thousand could never be committed, and trying again did not help. A browser test hit it. Every limit now has room for more than twenty extra tries, and a test commits an unlucky lot.
- **The devnet programs are not the ones in Meteora's SDK.** All three differ in size and hash. The tests pass on both. `scripts/fetch-binaries.sh` gets both sets and prints the hashes.
- **Rent is lower than the brief says.** Devnet charges 2,575 lamports per byte, about 0.00075 SOL for a token account. Opening a pool costs 0.0156 SOL and a migration 0.0084. `docs/MEASUREMENTS.md` has every step.
- **Three previews do not always fit in a transaction.** They do up to 256 pieces. Above that the proofs are one step longer, so the client sends two at a time.
- **Turbo's sandbox is not storage.** It deletes uploads after about three days and never posts them to Arweave. Lot 001 has to stay readable until it sells and after, so its ciphertext needs the permanent network. That is free at this size, but it is a public upload nobody can delete.
- **Solana's build tool makes programs that cannot be deployed.** `cargo-build-sbf` 4.1.2 still builds bytecode version 0 by default. Devnet and mainnet only accept version 3 for new programs. A local validator and LiteSVM run version 0 without a word. We found out by deploying to a local chain first. Everything is now built and tested as version 3.
- **The public devnet RPC is stricter than its docs.** It allows ten `getSignatureStatuses` in ten seconds and never answers `getTokenLargestAccounts`. Our first sale on devnet went void because of it. The client now keeps under the limits and waits when told to. The website's server has an RPC of its own.
- **The small store is Postgres, not a key-value store.** The one we wanted has no free plan for this account. The website only needs it for limits and the practice queue, so two small tables do.
- **A new file reaches Arweave's gateways at different speeds.** Turbo's own has it at once, the others take minutes. The sealer asks Turbo's first.
- **Meteora rounds the last bid up.** The curve can end one lamport over the reserve.
- **Our error codes start at 7000.** Meteora's start at 6000. A test that expects "not published" must not pass because Meteora said something else with the same number.

## Checks we added to the brief's list

The brief lists what `open_bidding` must check in the Meteora config. These holes were still open, so the program checks them too:

- The bidding fee is a flat 1 percent, with no schedule and no dynamic part. A config could otherwise charge 50 percent.
- No discount for the first swap, which would let a creator buy first and cheaper.
- The price may not double between the first bid and the last. The house curve rises 1.87 times.
- Nearly all of the supply has to be on the curve or in the pool. Otherwise a creator could hold back tokens and claim refunds with them.
- Bidding cannot open on a lot whose key is already public.

An attack review then found four more, all with working exploits. `SECURITY.md` has the details:

- The quote token may not have a freeze authority. This rules out USDC, which a mainnet version would have to decide about.
- The curve must be one even segment.
- The raise is at most 75 percent, not 99.
- Every lot has exactly a billion tokens.

## Choices

- **Refund rate.** After a default, each token gets its share of the vault, counted over the whole supply. Tokens in the pool count too, because anyone can buy them and claim. If nobody does, that part of the vault stays where it is.
- **Payouts go to the token account that belongs to the payout address.** One address to check, and no way to pass another.
- **An expired draw voids the lot instead of failing.** A failed transaction leaves no trace, and people should be able to see how often a creator had to start again.
- **Lot accounts are never closed.** The rent, 0.0022 SOL, buys a permanent record of void and abandoned lots.
- **Pictures and sound are sealed uncompressed,** as tiled TIFF and plain WAV. Any piece of them can be shown alone. A slice of a JPEG cannot.
