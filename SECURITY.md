# Security

**Nobody independent has audited this.** The people who wrote it also reviewed it. It runs on devnet with test money.

Report a problem by opening an issue. If it can take money from somebody, please ask for a private channel first.

## What the program promises

1. The creator is paid nothing by the lot until the key is on the chain. That covers the raise, the bidding fees and the pool fees.
2. After a default the lot never pays the creator, and the refund vault covers every claim.
3. Whoever calls an instruction cannot choose where the money goes.
4. A lot only opens on the house terms.
5. The draw gives the same ten pieces whenever it is called.

Each promise has tests in `tests/`, run against Meteora's real programs. Every test that expects a refusal checks the exact error.

## What it does not promise

These are limits of the design. No test fixes them.

**The work**

- **Quality is not judged.** Ten random pieces show whether a work is mostly real. If 30 percent of it is junk, at least one preview shows it about 97 times in 100. At 20 percent it is 89, at 10 percent it is 65. Nothing says whether the work is any good.
- **Rights are not proven.** Anybody can seal a file they do not own.
- **Once it is free, anyone can read it.** That is the point, and it cannot be undone.
- **The key is not the work.** The program cannot see whether the encrypted pieces are still online, or whether an undrawn piece decrypts. A creator could be paid for a key that opens nothing. The site checks storage before it lists a lot. Anybody can download the encrypted pieces before they bid.

**The draw**

- **A creator can start over.** Each lot gets its own draw and costs about 0.0022 SOL. A work that is a quarter junk needs around 23 tries on average before ten clean previews come up. The site counts a creator's void and abandoned lots in public, but a new wallet starts at zero.
- **A block producer can nudge the draw.** Whoever leads the target slot has some influence over its hash. So we say the previews are "picked by the chain", and not more than that.

**The money**

- **An early bidder can come out ahead of a late one.** That is how a curve works. On a lot of 100, the first bidder can take up to about 14 from the people who bid after them by selling back near the end. The creator can be that bidder.
- **A creator can bid on their own lot,** also to meet the reserve.
- **A default costs bidders.** On the house terms they get back about 58 of every 100 through refunds, or 62 if they sell an eighth of their tokens to the pool first. The rest is locked in the pool, or belongs to tokens that nobody brings back.
- **Referral fees go around the lot.** Meteora lets whoever builds a bid name a referrer, and pays them from its own share. On a lot of 100 that is about 0.04, and it could be the creator. This site names nobody.
- **After a default, later pool fees are stuck** in the lot for good.
- **Up to 1 percent of the tokens can end up with the House,** which cannot use them. That waters refunds down by as much.

**Time**

- **A creator who is late can lose everything.** After the grace period anybody can declare a default. If the creator publishes at that moment, somebody can see the key on its way and get the default in first. The key is then public and the creator is paid nothing. The tool warns from one minute before the deadline.
- **A key sent too early cannot be called back.** The tool waits until the last bid is finalized, so that it cannot be undone after the key is out.
- **Clocks on the chain are not exact.** The shortest grace period is an hour, so a few seconds do not matter.

**Other people's code**

- **Meteora can upgrade its programs.** All five promises depend on them.
- **Our program can still be upgraded.** Whoever holds the deployer's key can put another program in its place, and that one could take a raise without publishing a key. All our promises hold for the program that is there now. The authority can be given up for good, and has not been. The site and `s2e verify` read that from the chain.
- **We trust the RPC.** The verifier checks hashes, but an RPC that lies about the Lot account can fool it. Use one you trust, or two.

## How we attacked it

We wrote the program, tested it, and thought it was done. Then a reviewer that had not seen our conclusions was asked to break it. It found four holes, all in what `open_bidding` accepted. All four were fixed before the first deploy, and `tests/review/closed.test.ts` keeps them closed.

| Hole | What it allowed | The fix |
| --- | --- | --- |
| Any quote token was accepted | A creator who can freeze the token freezes Meteora's vault after the hammer. Nobody can ever declare a default. | The token must have no freeze authority. The lot names its token from the start. |
| Only the first and last price were checked | A curve that sells half the tokens cheap and half dear. The creator takes the cheap half and sells it back to the room for 31 of every 100. | The curve must be one even segment. |
| The raise could be 99 percent | Refunds are per token, so whoever bought first and cheapest got back more than they paid. A default on purpose gave the creator 15 of every 100. | The raise is at most 75 percent. Break-even was between 80 and 85. |
| The supply had no minimum | With 31 tokens in total, 41 bids of 2.5 met a reserve of 100 and bought nothing. | Every lot has exactly a billion tokens with 6 decimals. |

### What was tried and did not work

Tested, in `tests/attacks.test.ts`, `tests/money.test.ts` and `tests/review/attempts.test.ts`:

- Asking Meteora for the raise, the surplus or the fees with the creator's own wallet, at any point. The lot holds the role.
- Taking the creator role back. Only the lot could sign, and the program has no instruction for it.
- Pointing a payout at another account, or naming another payout wallet.
- Using one lot's key to open another lot's curve or pool position.
- Passing a pool, a config or a vault from another lot, a copy with a different owner, or the wrong type of account.
- Trading between the creation of the pool and the start of bidding, including buying and selling everything back.
- Opening with a config that differs from the house terms in any one checked field. There are 47 of these.
- A fake `SlotHashes` account, a repeated draw, an early draw, a late draw.
- Opening a piece that was not drawn, a wrong key, a proof that is too long or too short.
- A key tree built from two master keys. The previews open, but no key can be published, so the lot can only default.
- Collecting the raise twice. Claiming a refund twice with the same tokens. Claiming with somebody else's tokens or another coin.
- Declaring a default before the hammer, during the grace period, or after the key is out.
- Publishing after a default and then asking to be paid.
- Sending SOL to the refund vault's address first, so that it cannot be created.
- Sending money to the vault or burning tokens early to make the sums wrong.
- Minting more of the lot's coin, or freezing it. Neither authority exists.
- Random orders of bids, sales, payouts, migrations, defaults and refunds, checking every balance after every step.

Argued from the source, not tested:

- Acting as the House. No instruction signs for it.
- Token-2022 coins with transfer fees or hooks. The account types and the config check refuse them.
- Splitting refund claims to gain from rounding. Every claim rounds down.
- Moving the time of the hammer. Only the bid that completes the curve writes it.
- Forging a proof by passing an inner node as a leaf. Leaves, nodes and padding are hashed with different prefixes, leaves include their number, and the length of a proof is fixed.

Every field of Meteora's config that the program does not check was read as well. The ones left are only used by features that the checked fields switch off.

## The master key

The sealer writes it to one file that only its owner can read. It refuses to put that file inside a git repository, never overwrites it, and asks for the path of a second copy before it goes on. It never prints the key and never sends it anywhere except in the transaction that publishes it.

The practice lots on the site are different. The site sells those itself, with public-domain texts, and keeps their keys on its server.
