# Launch

What is on devnet, with links, and what is not. A line without a link has not happened.

## Status

The program is on devnet, and the chain holds exactly the build whose hash is below. [Deployed on 27 December 2026](https://explorer.solana.com/tx/24gwWxGSSozq3MvaQM8MM457TC1ED4Uda4S8gNazte8ANsSLvAXzqSSTJZgDUeB3Pt1fzRor2q9xRovVaVASMxZu?cluster=devnet). One sale has run from start to finish. One default with refunds has too. The website is at https://sold-to-everyone.vercel.app. Lot 001 is not open yet. The upgrade authority is not revoked, so the deployer can still change the program.

## What has to be funded

The faucet at https://faucet.solana.com wants a browser login, so a person did this. The deployer got 5 SOL.

| What | SOL | Why |
| --- | ---: | --- |
| Deploying the program | 1.00 | Rent for 386,088 bytes. It comes back only if the program is closed. |
| Two rehearsals, one sale and one default | 0.13 | Four wallets each: creator 0.032, two bidders 0.005 each, a stranger who does the cranking 0.02 |
| Two kinds of test money | 0.01 | Mints with names |
| Opening Lot 001 and publishing its key | 0.03 | 0.0207 to open, then the payout |
| The porter: bids and paddles | 0.15 | 0.0015 for the first bid of each new paddle, then almost nothing |
| The porter: practice lots | 0.60 | 0.02 each, so about 30. When it runs low, practice lots stop first and bids on Lot 001 go on. |
| **Total** | **1.92** | What is left pays for more practice lots |

Costs per step are measured in [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md).

## Addresses

| What | Address |
| --- | --- |
| Program | [ATkEztJrUo2dMYDFUA72FdVPvNcsq5ffUUcQaG7fHYir](https://explorer.solana.com/address/ATkEztJrUo2dMYDFUA72FdVPvNcsq5ffUUcQaG7fHYir?cluster=devnet) |
| Deployer, and upgrade authority. It is not revoked. | `AnV6qaPAZJ2BXdx6dEFJFCZCohUy8rvqMuEByE9nqqNc` |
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

`scripts/rehearsal.ts` takes a lot through its whole life and writes down every transaction. Steps that must fail are sent anyway, so the refusal itself is on the chain. All links are devnet. We held every wallet in here ourselves.

### One sale

Lot [28za6CxguVrwU48ZP8p9BCfJ114VhCiqL26wrCwmnhkt](https://explorer.solana.com/address/28za6CxguVrwU48ZP8p9BCfJ114VhCiqL26wrCwmnhkt?cluster=devnet). Reserve 10 in test money. The creator was paid 7.0000. Alice bid 4, changed their mind and got 3.9204 back. A stranger who never bid downloaded the work and checked it, byte for byte. The locked pieces were in test storage, which forgets them after about three days, so that last check cannot be repeated later.

| Step | Result | Transaction |
| --- | --- | --- |
| fund the wallets | Done | [3dXqgGFS](https://explorer.solana.com/tx/3dXqgGFSCUy5tHpjPy6sYKQPQw7iAHSgNWwaRcVCCo987vu1hKQ3MsDTuCxxJBZcUj3y7hF7JtyAFNPadunAj8tz?cluster=devnet) |
| commit | Done | [4fy5k79n](https://explorer.solana.com/tx/4fy5k79nAb16WpaUY1mu3wVaJ6ApCbAwXwgkLUWjyf1JYsmKLeLhDgZ6CsV8kvWT17GWS8gq1xgFawuEyz31LDuH?cluster=devnet) |
| draw | Done | [LfEaSb3J](https://explorer.solana.com/tx/LfEaSb3JVgcVXM3H86fV49yZ65QHaaSCP8CfqkVNGA8LyrH4kHGhQi3EGzt1xRY3F6QX5TBeNMPdnEkkkCRwr5i?cluster=devnet) |
| open previews, part 1 | Done | [XKajEesd](https://explorer.solana.com/tx/XKajEesd3khhQHmGmNdo2e7ypiXy8qHXCmut8E3PrYiXGqxQizoFJcqfD6SbWSV7scX2WEc5VU2WADCY2t2giLv?cluster=devnet) |
| open previews, part 2 | Done | [5om43DgW](https://explorer.solana.com/tx/5om43DgWPzphtpwMu4KfwaABBeG3w23r2t18FL7bPSGTedqhh9iryyQ7CKVKV6fqmuwuqtBsVSwiZEpeREii5RxW?cluster=devnet) |
| open previews, part 3 | Done | [5E1Vwgej](https://explorer.solana.com/tx/5E1Vwgejd5NUzFM1TgTVaotxPkA8MjHYjGC4e8Q68agBDRb3tdQnQiX1rLnuvUW2xseutSEXr5aMuhuFhurgmqFs?cluster=devnet) |
| open previews, part 4 | Done | [4RiXCRmT](https://explorer.solana.com/tx/4RiXCRmT21hhPBrSarZeQmZSXwD3FDqE6cb2prHywYcyEkifaUQvPLJfUX5jt2SaxzxwhnyESfdSeLnVdUwJURuN?cluster=devnet) |
| create config | Done | [eRcEbZGA](https://explorer.solana.com/tx/eRcEbZGAstBCKRrfzUYkGnUCMbED1U3UH22FBpK6vf4PQp7VeuonT7Jj7jDXUJCSqCivEtrZ7YvkpJWMXXESbdY?cluster=devnet) |
| open bidding | Done | [3q9bbUch](https://explorer.solana.com/tx/3q9bbUchfHWsrDzMPnTaoruHmWrZmWxTy3SNCWXg9m3GDZ5dbqwvZJtqxM5FcdRUGZkqFGowmQ3BrJm51So4kuHu?cluster=devnet) |
| Alice bids 40 percent of the reserve | Done | [4hNUQSii](https://explorer.solana.com/tx/4hNUQSiiss1LAQKNpqQB34hoeKxxNSorgZcv9wDGjiHK6cBXZqGwHHw7vbVV4c31QZz5dVQrDRARkVcX2eUTKujc?cluster=devnet) |
| Alice changes their mind and sells back | Done | [VJ7RCAKH](https://explorer.solana.com/tx/VJ7RCAKHUPTqYESByYYn1rYmqihBf9Gpe64hGsWx8pND4xYQm974Bv3CSn3QHFm4dZJLCjZW6PxXhyCSKFeNxui?cluster=devnet) |
| Alice bids 60 percent | Done | [5DDyCyup](https://explorer.solana.com/tx/5DDyCyupZvsUbn8ZeAswkgsFyVSqXKjd39cE1F8hYufno4Wj9jpDV5EDwAwmaLTcSUuig7n8D7QsGcZbGqeJd4dg?cluster=devnet) |
| Bob bids too much, and only what is needed is spent | Done | [2gA9DfZP](https://explorer.solana.com/tx/2gA9DfZPdaYiLi5kfjwYHyk16avDY24XLKwgosBN9y2fBhAgSHaveUCj3Aq7UxG1o3rFHbKN3n22QiWPPjpAa8eN?cluster=devnet) |
| Payout before the key is public | Refused, error 7043 | [5sTNbDgp](https://explorer.solana.com/tx/5sTNbDgppWahormhjDcgKhQHc5dHUUExyfnQSrNn9xLS1xDxFXH6XpkVuzoew4oupE6hufdq2NDqcbYzH4QKa9oP?cluster=devnet) |
| The creator asks Meteora for the raise directly | Refused, error 6022 | [4kpRx78J](https://explorer.solana.com/tx/4kpRx78JxyaJyEdVuNafNv8JCqFbWPksNZvN2eNEmUSjtE4Prn1rGTS2K6qXykG1c9rF6J2KVqwUshd8GxMQYxwD?cluster=devnet) |
| The creator asks Meteora for the bid fees directly | Refused, error 6053 | [bjt1MipN](https://explorer.solana.com/tx/bjt1MipNfZGgeJh2X7MFc1DQgLejPVmTvnrvgagXRegiZtTvG4Kp87xsCYcijuFbuXSUdWaD6LYVEfSFzSbd643?cluster=devnet) |
| Key published and creator paid, in one transaction | Done | [vA574ymm](https://explorer.solana.com/tx/vA574ymmgoYdYXbM4Sdwho4cDmyBRrRdPBFkgzdvKV7ZbKS99F32E86xxC6tGMDgSc64DQzzhHXgn1RziBysB6m?cluster=devnet) |
| The raise a second time | Refused, error 6040 | [4nYZHEPw](https://explorer.solana.com/tx/4nYZHEPwvoRaABsP2w9dFnVERQUqzKaGvuhyPZ71epez2Ry5jrba7tAZTsdkGcZnGnqS3Pf5MDFTAHQPBKezgNDL?cluster=devnet) |
| The creator asks Meteora for the bid fees directly, after the sale | Refused, error 6053 | [5LCtcD1i](https://explorer.solana.com/tx/5LCtcD1iA2oSwb7JnfxMSeMUug6ovw5tBtjhecybvYU4gY1pM4NAGtyxy9wdrBBYPkuhWLhxLqTEV9DDvie4ieZc?cluster=devnet) |
| A stranger collects the bid fees for the creator | Done | [swUP8CJF](https://explorer.solana.com/tx/swUP8CJF7WAw6eGMqSPJL7DqzAAWKTg98d7KT1GLar8Z6cKdtquAaVGnkovEBoXYZT5jwpC8rKr88LCydAJzSgS?cluster=devnet) |
| A stranger migrates the pool | Done | [UJSXPJAC](https://explorer.solana.com/tx/UJSXPJACf2YsEpEyBERKkiJJo95ki9rBWXMMqTPR8JrzUUgVu9zzkHJ3BEGtrWcJHSREYiUwuthwVGfeHJKLM9t?cluster=devnet) |
| Alice sells in the pool after the sale | Done | [2HL8HZq1](https://explorer.solana.com/tx/2HL8HZq16RALhr9ZVHRHGUBAdk5vWxCn1m76BG6VGs2BojEn2FyACFdWEv5NsgXPkPAKinfWkfw2NpYJywyQGx5T?cluster=devnet) |
| A stranger collects the pool fees for the creator | Done | [3EccTKpz](https://explorer.solana.com/tx/3EccTKpzax51hkKZeMNi5UoQAsYrqYvtPX6GMAndJCJf7vwmst16zyBdMKjaV3e4VMXfdgob3zRo1LcgPVN8KxJL?cluster=devnet) |

### One default, with refunds

Lot [ErGdDA2cMzWZFVwpcBn4pHWoVvwDwm38Vb86hFfK3Reg](https://explorer.solana.com/address/ErGdDA2cMzWZFVwpcBn4pHWoVvwDwm38Vb86hFfK3Reg?cluster=devnet). The creator never publishes the key. The hour of grace is the shortest the program allows.

Alice held two thirds of the tokens and got 3.9053 back. Bob held one third and got 1.9531. The reserve was 10. After that the creator published the key anyway, and was paid nothing.

| Step | Result | Transaction |
| --- | --- | --- |
| create test money | Done | [66BoFEct](https://explorer.solana.com/tx/66BoFEctJCrt4Z4BvcKFPcABwWTzK6bvo1VDJcempihq6vJnPbQ1ZNHyKPdFgq32HMpDXDzUAQ9db72PnHXKRMt?cluster=devnet) |
| fund the wallets | Done | [4pfWZgeo](https://explorer.solana.com/tx/4pfWZgeoQGwmab81eA47hwrpXbhdUpPevfz6pDabjzxyG6tFXb3YTi39yzL8uz3o1s4tTMG27fYwdmPLuVpDUuLN?cluster=devnet) |
| commit | Done | [YQZJXvCK](https://explorer.solana.com/tx/YQZJXvCKAL39JiGiYxQFYhsiyBdEHGwbgBJSeKugVHcyw7g8HzUuu4G4WbG5Danb1LDWAvk5AwrS2UBbaFPVaMR?cluster=devnet) |
| draw | Done | [afv6H49y](https://explorer.solana.com/tx/afv6H49ydS7dyzY2QjLJzicRYAzRKTaGg4MMwEbNzT7LVhzpdnmkDpb7rTScHLRWBLyFr6G8RbUoRsnj6kg2qt8?cluster=devnet) |
| open previews, part 1 | Done | [3t2PAzi9](https://explorer.solana.com/tx/3t2PAzi9hTWT5ggeJwxsPVvE4mAJhRTwvKAEPtwguAMPw5EQPMZxKn1y7E32nDsngFBNRzp9ZmYr8x6TyCqsyfvC?cluster=devnet) |
| open previews, part 1 | Done | [3gzkTrWK](https://explorer.solana.com/tx/3gzkTrWKNR9jvS3YSqGerxUKBnwyN2WqH9sZHd5EPUgabBNnjrAZ1cMaSewhqd5hrSp3ubkbyPj4HCsmy9X6RZb9?cluster=devnet) |
| open previews, part 2 | Done | [3TMaUpcU](https://explorer.solana.com/tx/3TMaUpcUBJWpgD2bSSuc4Re8ggvtZcHcGCFGZEp8J2ACbXAxzPKExfx8BM3RRMfLx9UEWdFc5qPkFYewnqYZL1hX?cluster=devnet) |
| create config | Done | [4q49aYQq](https://explorer.solana.com/tx/4q49aYQqf2NMKVxoqLogVrrJpDnwHHrAQ7xZwPYSbmi9Rf1Y5ER8fQTTWm5EyfTTpaxaiscrndpK2EAAsCZ7GgYA?cluster=devnet) |
| open bidding | Done | [e8McnKQK](https://explorer.solana.com/tx/e8McnKQKzNVq6kypG6mLvp9MBPjmYJDZ9MwUJNN35vMpHQkRoSvatMdSHatetcCeSnC8zXmVkLL9CticqaxvLRD?cluster=devnet) |
| Alice bids 40 percent of the reserve | Done | [64NRBkK1](https://explorer.solana.com/tx/64NRBkK1Kkqq46HZdDoJe6cZc2NxhgJujMGTipqcECWAWTkZyohp5Zfzn9nLbKuTB57pacVG2FognyWyuwyRCkFH?cluster=devnet) |
| Alice changes their mind and sells back | Done | [5Pq3PXs2](https://explorer.solana.com/tx/5Pq3PXs2bnZkvgJWp7hmFKdKeT9syPeWcnipe5zgE2V82DfpXo7fN6SKYz21p7RUMszjk71LX3SawkFtr6UtSiRN?cluster=devnet) |
| Alice bids 60 percent | Done | [GVdA8T9A](https://explorer.solana.com/tx/GVdA8T9A9RDQ2sLHtW5GmWRZ2vgNFUHcjFw5TwKzYr7N9ybufZzkHdmL52u1syCaTA3KdrCWgMqP4mhX3FKLorV?cluster=devnet) |
| Bob bids too much, and only what is needed is spent | Done | [5in3N8kN](https://explorer.solana.com/tx/5in3N8kN4u296USJWrvNvsmHSNwRFnH9dkmZWum1R3VB9b2NuMxwiCayJgsUzRzkJfQ9dMWfC9UT29CX6nBVuw7n?cluster=devnet) |
| Payout before the key is public | Refused, error 7043 | [567hCtzF](https://explorer.solana.com/tx/567hCtzFv6hjfdCwyLAbscNJV43XbxsSyBwh6iqRQMmRBfUcmjYpZgyNRJPd8h4FNSthmDrdvXCgqAaGBzwynDSm?cluster=devnet) |
| The creator asks Meteora for the raise directly | Refused, error 6022 | [4yJo4CAD](https://explorer.solana.com/tx/4yJo4CADC3PFyTYGHtxmU1k3t4mJnN75awC88em6BMJRr6KcUEy3CAFQo5Wh37v7H66ZwnDE3vhzsNj2B2kAf595?cluster=devnet) |
| The creator asks Meteora for the bid fees directly | Refused, error 6053 | [2UKDPNEb](https://explorer.solana.com/tx/2UKDPNEbRnJkzLeSqbsffF7iC52JoumAb5FMwZW7hGQ9sLyTRa2PZaDnMyqvUk3fpPxmjE8JL6itaxRz2BKQBnZv?cluster=devnet) |
| A stranger migrates the pool | Done | [aUZd2V3U](https://explorer.solana.com/tx/aUZd2V3UbETwCiTNTdqC3WAERPoAYbu84t5gG5khddWeatBWtkMjGa7PwhV19KbqqF7jAgFpEizJtpaWXapNdYP?cluster=devnet) |
| Default before the hour is over | Refused, error 7045 | [4ewbGk8g](https://explorer.solana.com/tx/4ewbGk8gHADtnHsYtdPozaXRexrawUTkmaTHjLtN1bsNVi9NhKkzodUoNFifE3Ta1eg2JCnZUyyiHMjaw4YwQvoQ?cluster=devnet) |
| Anyone declares the default | Done | [5X6MG2gN](https://explorer.solana.com/tx/5X6MG2gN3doDbj4VEGwXLbh75GvfwdbL4iz1nvwqcEuSkojer45hQHHe71Lma3wptkpQ1BekJ4ucvkWP3eJWxign?cluster=devnet) |
| Alice is refunded | Done | [3tjo3iwU](https://explorer.solana.com/tx/3tjo3iwUemSM8YAb7mNxjscM43TuohdAWZUW5cbkrP9ESaG4PEQsbZAtauGs4UEpFXxFj77krSP4npCZVshW7eoi?cluster=devnet) |
| Bob is refunded | Done | [5d5drA6M](https://explorer.solana.com/tx/5d5drA6MkWtpiswTyoS3u7MyqskvPwy3tw8qQt9uaVjbtxP9qvGqhc3ppMq81GY1kkpEG1ANAjrZJC1mBLiXfara?cluster=devnet) |
| The creator publishes too late | Done | [2aMhDR15](https://explorer.solana.com/tx/2aMhDR15RfgZVakzNw3yrq78Z8zTJGALu7k2W8ubd6GxMaAtb94CLDiamrpfjj4DvHXVUCquorj6bGhhLLRqkSGd?cluster=devnet) |
| And is paid nothing | Refused, error 7046 | [4NL1KY78](https://explorer.solana.com/tx/4NL1KY78Skrmj6thahU5Shp3u3PCVDKXi651zBpsa8dFTaK921bsLzjMz9osFoyB7azXpyJU81C8Jk3zmmxd1pHg?cluster=devnet) |

### One that went void by accident

Lot [8cLWRNNKZKgLbfJ4tM2v3X3uZytHHwsvVqoedpGQK3Pt](https://explorer.solana.com/address/8cLWRNNKZKgLbfJ4tM2v3X3uZytHHwsvVqoedpGQK3Pt?cluster=devnet). The public RPC told our script to slow down, and the script stopped instead of waiting. When it ran again, the time for the draw was over. The program gives no second draw, so the lot is void. That is the rule working. The script now waits when it is told to.

| Step | Result | Transaction |
| --- | --- | --- |
| fund the wallets | Done | [2gbFxZpt](https://explorer.solana.com/tx/2gbFxZptadMmFgZxqCrv2aiLWJxziu3hFdteG19XY2cF3necQvm3zafk8GFNtg4XNceNowuTQVHsFVkn2QqnyMG5?cluster=devnet) |
| draw | Done | [26RNaBhJ](https://explorer.solana.com/tx/26RNaBhJ2UrAdZbAJ1rEegf9b2zzzKHMjdRLVaDW7KVnPv2Xhq7LsbLk5qEsKgk3fb3vtoVF5XN7mMPLgcFbEJC6?cluster=devnet) |

## The website

It is at https://sold-to-everyone.vercel.app and runs on devnet. Its own source is Lot 001, so it stays closed until that sells. Lot 001 is not open for bids yet. It was sealed at an earlier version, so it has to be sealed again, with a new key, at the version that is live when it opens. Whoever asks the site for mainnet is told that nobody independent has audited the program, and that it is not there.

One lot went through it from start to finish, in a browser: [715kfF7zb7dguyesoexk2ZTjEAwjQ337VdXDJZG1sYc7](https://explorer.solana.com/address/715kfF7zb7dguyesoexk2ZTjEAwjQ337VdXDJZG1sYc7?cluster=devnet). It is a test text of ours, and we were the only bidder. The browser locked it, put it into permanent storage, opened the lot, and later published the key. This one can be checked for as long as devnet and Arweave last, without the website:

```sh
s2e verify 715kfF7zb7dguyesoexk2ZTjEAwjQ337VdXDJZG1sYc7 --out ./copy
```

| Step | Transaction |
| --- | --- |
| commit | [21xJH6w3](https://explorer.solana.com/tx/21xJH6w3kngg1SCWYSyVhcTH9st8kKvEYsUSLZGjgdt8cPniikgB7WQW5wXXDNRwEqLWXDQxjmXWLy5TBsyxMKQv?cluster=devnet) |
| draw | [4KYFGmgt](https://explorer.solana.com/tx/4KYFGmgtTyBHYGNMReEfJFGuvC4TLhLomZMgkrvkBqg2iSjmLaD9tzc5epACeHx55SScCviPcXEoyqwynPU27R8r?cluster=devnet) |
| open bidding | [2sCiPyFb](https://explorer.solana.com/tx/2sCiPyFbNcA1VEQACh4a2KXkwpYthKxmtSgZjeAUNZVLqQRpsMhPQWsVuBUwuBCdeGzUqUAvgFVVNk3vtmpjarZv?cluster=devnet) |
| publish the key and pay the creator | [2H8zPrGv](https://explorer.solana.com/tx/2H8zPrGvx4VcZd4LUAiG7iTLycUKMDmuzuEAFWnZLQto5sUXMAizzsGoCRBry3kEe1P2xUUC49eowVCmjDnrGJcp?cluster=devnet) |

The replay on the site is a practice lot that we played ourselves, with four paddles: [7xoDC1M3ewfMMX2XtSCBLWE4JSA9GHuv4HgyzQKJsPaX](https://explorer.solana.com/address/7xoDC1M3ewfMMX2XtSCBLWE4JSA9GHuv4HgyzQKJsPaX?cluster=devnet). The site says so while it plays.

## Posts

Drafts. The owner of the project posts them.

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

Post this one after Lot 001 is open. Before that its fourth paragraph is not true.

> Shipped: Sold to Everyone. Things are sold here once, to everyone.
>
> A small program holds the creator's seat in a Meteora curve. It pays out when the key is public, and not before. Here it is saying no: https://explorer.solana.com/tx/5sTNbDgppWahormhjDcgKhQHc5dHUUExyfnQSrNn9xLS1xDxFXH6XpkVuzoew4oupE6hufdq2NDqcbYzH4QKa9oP?cluster=devnet
>
> You can finish a practice lot on your phone, without a wallet: https://sold-to-everyone.vercel.app
>
> Lot 001 is the source code of the website you bid on. It is locked. 100 in test money lets it out.
>
> Devnet, test money, not audited. @MeteoraEco #Shipmas
