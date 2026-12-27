import { expect, test } from 'vitest'
import { Chain } from './helpers/chain.js'
import * as client from './helpers/client.js'
import { Bank, TestLot, TSOL } from './helpers/lot.js'

/** `SwapSlippage`-style refusal from Meteora when the price moved further than the bidder allowed. */
test('quotes match what the curve does, to the last unit', async () => {
    const chain = await Chain.start()
    const bank = await Bank.open(chain)
    const lot = await TestLot.open(chain, bank)
    const curve = () => ({ pool: lot.poolState, config: lot.configState })

    for (const amount of [1n, 5n * TSOL, 40n * TSOL]) {
        const bidder = await bank.bidder(amount)
        const { tokens, spent } = client.quoteBid(chain.rpc, curve(), amount)
        await lot.bid(bidder, amount)
        expect(await lot.tokens(bidder.address)).toBe(tokens)
        expect(await bank.balance(bidder.address)).toBe(amount - spent)
        if (tokens === 0n || amount === 40n * TSOL) continue
        const { back } = client.quoteSell(chain.rpc, curve(), tokens)
        await lot.sellBack(bidder, tokens)
        expect(await bank.balance(bidder.address)).toBe(amount - spent + back)
    }

    // The last bid is bigger than what is missing. The curve takes what it needs.
    const last = await bank.bidder(500n * TSOL)
    const { tokens, spent } = client.quoteBid(chain.rpc, curve(), 500n * TSOL)
    expect(spent).toBeLessThan(70n * TSOL)
    await lot.bid(last, 500n * TSOL)
    expect(await lot.tokens(last.address)).toBe(tokens)
    expect(await bank.balance(last.address)).toBe(500n * TSOL - spent)
})

test('a bid is refused when the price ran away since the quote', async () => {
    const chain = await Chain.start()
    const bank = await Bank.open(chain)
    const lot = await TestLot.open(chain, bank)
    const bidder = await bank.bidder(10n * TSOL)
    const { minimumTokens } = client.quoteBid(chain.rpc, { pool: lot.poolState, config: lot.configState }, 10n * TSOL)
    await lot.bid(await bank.bidder(60n * TSOL), 60n * TSOL)
    const late = client.bid(chain.rpc, { pool: lot.pool, bidder, amount: 10n * TSOL, minimumTokens })
    const error = await chain.send(await late, bidder).then(() => null, (e: { code?: number; message: string }) => e)
    expect(error?.code).toBe(6002)
    expect(client.explainCode(6002, [])).toMatch(/price/i)
})
