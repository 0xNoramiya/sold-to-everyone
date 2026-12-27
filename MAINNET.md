# Mainnet

It is off. The client refuses `mainnet` unless it is told `allowMainnet: true`, the command line tool wants `--i-understand-mainnet-is-not-audited`, and the scripts that hand out test money refuse it outright.

Nothing has been deployed there. This is what is missing first.

## An independent audit

Nobody outside this project has reviewed the program. Our own review found four ways to cheat bidders, after we thought we were done. A paid audit has to cover our program, the way it uses Meteora, and the sealed format.

Meteora's programs can be upgraded by Meteora. An upgrade could break the escrow or a payout. We need to know how upgrades are announced, and to run our tests against each one before it goes live.

## Legal advice

Every lot issues a token to the public. The questions are different in every country:

- Is a lot's token a security, a crypto-asset under MiCA, or something else? Who is the issuer: the creator, the House, or both?
- Does the site need a licence to show a bid button?
- Tax for creators and bidders. Consumer law and refunds. Sanctions screening.

A lawyer has to answer these. We have not asked one.

## Content

- A process for copyright claims, with a person who answers.
- Rules on what cannot be sold, and somebody who checks lots before they are listed. On devnet the owner approves each one by hand.
- Published work cannot be unpublished. Anything illegal that is sold stays readable by anybody with the key and the pieces. The site can hide it. Nobody can remove it.
- Proof that a creator owns what they sell. Nothing checks this today.

## Better randomness

The draw uses a slot hash. Whoever produces that block can nudge it, and a creator can start over with a new wallet. On devnet that costs patience. With money at stake it needs a verifiable random function, or a commitment from somebody who is not the creator. Starting over has to cost something too, for example a deposit that is lost.

## Storage that lasts

Someone other than the creator should hold a copy of the encrypted pieces before bidding opens. If the pieces are gone, the key opens nothing and the creator is still paid.

## Real costs

Measured on devnet's prices, in SOL. Priority fees come on top.

| | SOL |
| --- | ---: |
| Deploying the program, once | about 1.07 |
| Opening a lot: commit, previews, pool | 0.018 |
| A new Meteora config, if no lot with the same reserve exists | 0.003 |
| Moving the pool after the sale | 0.008 |
| Payouts, first time per token | 0.001 each |
| A bidder's first bid | 0.001 |

On devnet a sponsor pays for bidders. On mainnet somebody has to decide who pays, and what stops a bot from draining the sponsor.

## Operations

- An RPC provider with an uptime promise. The public one is rate limited.
- Monitoring of the hammer, the grace period and the jobs that move pools.
- A way for creators to publish on time. Miss the deadline and anybody can send the raise to refunds.
