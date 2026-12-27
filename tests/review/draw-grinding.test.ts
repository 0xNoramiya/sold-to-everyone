import { expect, test } from 'vitest'
import { Chain } from '../helpers/chain.js'
import * as client from '../helpers/client.js'
import { Bank, sampleWork, TestLot } from '../helpers/lot.js'
import { sol } from './curves.js'

/**
 * Every lot gets its own draw and a lot costs only rent. A creator whose work is partly junk
 * commits it many times and opens the one lot whose ten previews all miss the junk.
 */
test('a work that is a quarter junk gets ten clean previews after a few dozen lots', async () => {
    const chain = await Chain.start()
    const bank = await Bank.open(chain)
    const files = sampleWork(80_000)
    const isJunk = (index: number) => index % 4 === 0
    let cost = 0n
    for (let lots = 1; lots <= 300; lots++) {
        const lot = await TestLot.commit(chain, bank, { files })
        await lot.passDrawSlot()
        await chain.send(client.drawPreviews(lot.address), lot.creator)
        cost += 100n * 1_000_000_000n - (chain.svm.getBalance(lot.creator.address) ?? 0n)
        if (lot.state.drawn.some(isJunk)) continue

        const junk = Array.from({ length: lot.sealed.pieces }, (_, i) => i).filter(isJunk).length
        await lot.openPreviews()
        await lot.openBidding()
        console.log({ lots, pieces: lot.sealed.pieces, junk, drawn: lot.state.drawn, cost: sol(cost) })
        expect(lot.state.status).toBe(client.Status.Open)
        return
    }
    throw new Error('unlucky')
})
