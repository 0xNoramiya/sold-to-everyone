# Sold to Everyone

A launchpad where things are sold exactly once, to everyone.

A creator locks up a finished work and names a reserve. People bid by buying the lot's coin on a Meteora bonding curve, and can sell back until the hammer falls. When the bids meet the reserve, the creator is paid by publishing the key, in the same transaction. From then on the work is free for the whole world, including everybody who never bid. If the key never comes, the bidders can claim refunds.

This has been done before, with people in the middle. In 2002 supporters raised EUR 100,000 in seven weeks to buy Blender's source code from its investors and release it. In 1998 John Kelsey and Bruce Schneier described the idea as the Street Performer Protocol. It needed somebody to hold the escrow. Here a curve and a small program hold it.

**It runs on devnet with test money, at https://sold-to-everyone.vercel.app. Nobody independent has audited it.** Read [SECURITY.md](SECURITY.md) before you trust it with anything. The deployer can still replace the program, so for now you also have to trust them. The website and `s2e verify` read from the chain whether that has changed.

## The escrow

```mermaid
flowchart LR
    creator([Creator]) -- "locks the work, commits to the key" --> lot
    bidders([Bidders]) <-- "bid, or sell back" --> curve
    subgraph chain [On the chain]
        lot["Lot account<br/>holds the creator role in the pool"]
        curve["Meteora curve<br/>holds the bids"]
        lot -. "only the lot can ask<br/>for the creator's share" .-> curve
    end
    curve -- "70% of the reserve,<br/>only if the key is public" --> creator
    curve -- "30% opens the trading pool" --> pool[(Meteora DAMM v2)]
    curve -- "no key in time" --> refunds["Refund vault"]
    refunds -- "burn tokens, get a share" --> bidders
    creator -- "the key" --> world([Everyone])
```

The Lot is an account that only this program can sign for. It holds Meteora's creator role, so the creator's own wallet gets nothing by asking Meteora directly. The program asks on the creator's behalf, and only when the key is public. It has no admin key and no pause. No instruction can hand the creator role to anybody else.

## What bidders should know first

With the house terms and a reserve of 100:

- Bid 40 and sell straight back: you get 39.20.
- The creator is paid 70 when the key is published.
- If every bidder sells at once after the hammer, together they get back about 24.
- If the creator never publishes the key, bidders get back about 58 through refunds, or 62 if they sell some of their tokens to the pool first.

`tests/outcomes.test.ts` checks these against real runs of Meteora's programs.

You are not buying a copy. You are making sure everyone gets one.

## Try it

You need Node 22.18, pnpm 12, Rust, and the Solana 4.1 tools.

```sh
pnpm install
scripts/fetch-binaries.sh        # Meteora's programs, for the tests
ANCHOR=anchor scripts/build.sh   # Anchor 1.2.1
pnpm test                        # S2E_BINARIES=devnet uses what is live on devnet
```

Sell something of your own:

```sh
alias s2e="node $PWD/packages/cli/dist/main.js"   # after pnpm -r run build
s2e seal --work ./my-book --title "My book" --author "Me" --license CC0-1.0 \
    --reserve 100 --quote-mint <mint> --wallet creator.json --out ./lot-1
s2e open ./lot-1 --wallet creator.json
s2e wait <lot> --key-file <path> --wallet creator.json   # publishes when the hammer falls
```

Check somebody else's, with nothing but an RPC and storage:

```sh
s2e verify <lot> --out ./my-copy
```

## What is in here

| Folder | What it is |
| --- | --- |
| `programs/sold_to_everyone` | The program. Small enough to read in one sitting. |
| `packages/client` | Generated client, and one function per thing a person can do |
| `packages/sealer` | Packs, splits and encrypts a work. Runs in Node and in a browser. |
| `packages/verifier` | Checks a lot from the chain and storage alone |
| `packages/cli` | `s2e`, the command line tool |
| `tests` | Every rule and every attack, against Meteora's real programs |
| `docs/FORMAT.md` | The file format, precise enough to write your own verifier |

`PLAN.md` says what is done and what is not. `LAUNCH.md` has the transactions. `MAINNET.md` lists what is missing before real money.

MIT licence. Two files are Meteora's, see [NOTICE.md](NOTICE.md).
