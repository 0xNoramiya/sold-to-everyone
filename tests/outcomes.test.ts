import { CpAmm, deriveTokenVaultAddress } from '@meteora-ag/cp-amm-sdk'
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import type { KeyPairSigner } from '@solana/kit'
import { expect, test } from 'vitest'
import { Chain } from './helpers/chain.js'
import { dammPoolAddress, outcomesOf } from './helpers/client.js'
import { Bank, TestLot, TSOL } from './helpers/lot.js'

/** The site shows these numbers next to the bid button. Here they are held against real runs. */
async function finished(reserve: number) {
    const chain = await Chain.start()
    const bank = await Bank.open(chain)
    const lot = await TestLot.open(chain, bank, { reserve })
    const bidders: KeyPairSigner[] = []
    for (let i = 0; i < 4; i++) {
        const bidder = await bank.bidder(BigInt(reserve) * TSOL)
        await lot.bid(bidder, (BigInt(reserve) * TSOL * 3n) / 10n)
        bidders.push(bidder)
    }
    const sell = async (seller: KeyPairSigner, amountIn: bigint) => {
        const pool = await dammPoolAddress(lot.state)
        const { instructions } = await new CpAmm(chain.rpc).swap({
            payer: seller, pool, amountIn, minimumAmountOut: 0n, referralTokenAccount: null,
            inputTokenMint: lot.baseMint, outputTokenMint: bank.mint, tokenAMint: lot.baseMint, tokenBMint: bank.mint,
            tokenAVault: await deriveTokenVaultAddress(lot.baseMint, pool), tokenBVault: await deriveTokenVaultAddress(bank.mint, pool),
            tokenAProgram: TOKEN_PROGRAM_ADDRESS, tokenBProgram: TOKEN_PROGRAM_ADDRESS,
        })
        await chain.send(instructions, seller)
    }
    const held = async () => {
        let sum = 0n
        for (const bidder of bidders) sum += await bank.balance(bidder.address)
        return sum
    }
    const percent = (amount: bigint) => (Number(amount) / 1e9 / reserve) * 100
    return { chain, lot, bidders, sell, held, percent, terms: outcomesOf(lot.configState) }
}

test.each([1, 3, 100, 10_000])('reserve %i: what everyone gets back by selling at once after the hammer', async (reserve) => {
    const { lot, bidders, sell, held, percent, terms } = await finished(reserve)
    await lot.migrate(bidders[0]!)
    const before = await held()
    for (const bidder of bidders) await sell(bidder, await lot.tokens(bidder.address))
    const back = percent((await held()) - before)
    console.log(`reserve ${reserve}: said ${terms.recoverAfterHammer.toFixed(2)}, paid ${back.toFixed(2)}`)
    // Fees stay in the pool's price as each seller goes, so splitting the sale moves this a little.
    expect(Math.abs(terms.recoverAfterHammer - back)).toBeLessThan(0.3)
    expect(terms.raisePercent).toBe(70)
    expect(terms.priceRise).toBeCloseTo(1.87, 2)
})

test('what everyone gets back if the key never comes', async () => {
    const { chain, lot, bidders, sell, held, percent, terms } = await finished(100)
    await lot.migrate(bidders[0]!)
    chain.wait(3601n)
    await lot.declareDefault(bidders[0]!)
    const before = await held()
    // The best plan: sell about an eighth into the pool, and burn the rest for refunds.
    for (const bidder of bidders) {
        await sell(bidder, ((await lot.tokens(bidder.address)) * 12n) / 100n)
        await lot.claimRefund(bidder, await lot.tokens(bidder.address))
    }
    const back = percent((await held()) - before)
    console.log(`default: said ${terms.recoverAfterDefault.toFixed(2)}, paid ${back.toFixed(2)}`)
    expect(Math.abs(terms.recoverAfterDefault - back)).toBeLessThan(0.5)
})
