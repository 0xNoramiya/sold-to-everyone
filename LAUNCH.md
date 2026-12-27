# Launch

What is on devnet, with links, and what is not. A line without a link has not happened.

## Status

Nothing is on devnet yet. The deployer has no SOL. Everything below has run on a local chain with the programs that Meteora has live on devnet.

## What has to be funded

The faucet at https://faucet.solana.com wants a browser login, so a script cannot do this. Send devnet SOL to the deployer:

`AnV6qaPAZJ2BXdx6dEFJFCZCohUy8rvqMuEByE9nqqNc`

| What | SOL | Why |
| --- | ---: | --- |
| Deploying the program | 1.00 | Rent for 386,088 bytes. It comes back only if the program is closed. |
| Two rehearsals, one sale and one default | 0.13 | Four wallets each: creator 0.032, two bidders 0.005 each, a stranger who does the cranking 0.02 |
| Two kinds of test money | 0.01 | Mints with names |
| Opening Lot 001 and publishing its key | 0.03 | 0.0207 to open, then the payout |
| The porter: bids and paddles | 0.15 | 0.0015 for the first bid of each new paddle, then almost nothing |
| The porter: practice lots | 0.60 | 0.02 each, so about 30. When it runs low, practice lots stop first and bids on Lot 001 go on. |
| **Total** | **1.92** | Five would leave room for a second deploy and 100 more practice lots |

Costs per step are measured in [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md).

## Addresses

| What | Address |
| --- | --- |
| Program | `ATkEztJrUo2dMYDFUA72FdVPvNcsq5ffUUcQaG7fHYir` |
| Deployer, and upgrade authority until it is revoked | `AnV6qaPAZJ2BXdx6dEFJFCZCohUy8rvqMuEByE9nqqNc` |
| Meteora Dynamic Bonding Curve | `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` |
| Meteora DAMM v2 | `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` |

## The program

| What | Value |
| --- | --- |
| Hash of the verifiable build | `e3a95130f7370c8b5eeaef90766efde562a425b4fe6bb082226ee8c5ac6d4df9` |
| Size | 386,088 bytes |

Anybody can build it again and get the same hash. It takes about five minutes and needs Docker:

```sh
cargo install solana-verify --locked --version 0.6.2
solana-verify build --arch v3 --library-name sold_to_everyone
solana-verify get-executable-hash target/deploy/sold_to_everyone.so
```

An ordinary `scripts/build.sh` gives the same file, byte for byte. So what the tests ran against is what gets deployed.

## The two rehearsals

`scripts/rehearsal.ts` takes a lot through its whole life and writes down every transaction. Steps that must fail are sent anyway, so the refusal itself is on the chain.

| Must be refused | Error |
| --- | --- |
| The creator collects the raise before the key is public | 7043, key not published |
| The creator's own wallet asks Meteora for the raise | 6022, not permitted |
| The creator's own wallet asks Meteora for the bidding fees | 6053, unauthorized |
| Somebody declares a default before the hour is over | 7045, grace not over |
| The raise is collected twice | 6040, already withdrawn |
| The creator publishes too late and asks for the money | 7046, lot defaulted |

Both rehearsals are complete on a local chain. A stranger who never bid downloaded the work and checked it, byte for byte.

## Posts

Drafts. The owner of the project posts them. Links in angle brackets are filled in after the deploy.

### Challenge 4, with the video

> In 2002 strangers paid EUR 100,000 to set Blender free. Somebody had to hold the money.
>
> Sold to Everyone does it with a Meteora bonding curve. A creator locks up a finished work and names a reserve. You bid by buying its coin, and you can sell back until the hammer falls. When the reserve is met, the creator is paid by publishing the key. Then the whole world has the work, including everybody who never bid.
>
> So a crowd can pay for things no fund would look at. A font. A field recording. A dataset. The source of an old game. The work is already done, one sale covers it, and nobody has to be sold a copy.
>
> Most campaigns fund a promise. This one pays on delivery.
>
> Devnet, test money, not audited. @MeteoraEco #Shipmas

### Challenge 5

> Shipped: Sold to Everyone. Things are sold here once, to everyone.
>
> A small program holds the creator's seat in a Meteora curve. It pays out when the key is public, and not before. Here it is saying no: <transaction>
>
> You can finish a practice lot on your phone, without a wallet: <site>
>
> Lot 001 is the source code of the website you bid on. It is locked. 100 in test money lets it out.
>
> Devnet, test money, not audited. @MeteoraEco #Shipmas
