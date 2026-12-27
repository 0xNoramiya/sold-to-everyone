import { afterAll, expect, test } from 'vitest'
import type { KeyPairSigner } from '@solana/kit'
import { Chain, ProgramError } from './chain.js'
import { refundVaultAddress, Status } from './client.js'
import { amountIn, Bank, supplyOf, TestLot, TSOL } from './lot.js'

/** A small seeded generator, so that a failing run can be repeated. */
function dice(seed: number) {
    let state = seed >>> 0
    const next = () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    return { chance: (p: number) => next() < p, pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!, share: (of: bigint) => (of * BigInt(Math.floor(next() * 1000) + 1)) / 1000n }
}

const STEPS = 70
const START = 60n * TSOL

/** Everything a lot can do, thrown at it in any order. */
const ACTIONS = ['bid', 'bid', 'bid', 'sell', 'publish', 'raise', 'fees', 'pool fees', 'migrate', 'wait', 'default', 'refund', 'refund', 'sell'] as const

const seen: Record<string, number> = {}
const tally = (event: string) => (seen[event] = (seen[event] ?? 0) + 1)

/** Any order of events must keep the books straight. Set S2E_RANDOM_RUNS for a longer hunt. */
export function randomRuns(part: number): void {
    const runs = Number(process.env.S2E_RANDOM_RUNS ?? 8)
    // A random walk that never gets anywhere proves nothing.
    afterAll(() => {
        console.log(`part ${part}, runs that reached each step:`, JSON.stringify(seen))
        for (const step of ['bid', 'sell', 'raise', 'fees', 'migrate', 'pool fees', 'default', 'paid refunds']) expect(seen[step] ?? 0, `no run reached: ${step}`).toBeGreaterThan(0)
    })
    test.each(Array.from({ length: runs }, (_, i) => part * 1_000 + i))('run %i', async (seed) => {
        const { chance, pick, share } = dice(seed)
        const chain = await Chain.start()
        const bank = await Bank.open(chain)
        const lot = await TestLot.open(chain, bank, { reserve: pick([20, 40, 80]), raisePercent: 70 })
        const bidders: KeyPairSigner[] = []
        for (let i = 0; i < 4; i++) bidders.push(await bank.bidder(START))
        const stranger = await chain.wallet()
        const total = supplyOf(chain, bank.mint)
        const vault = await refundVaultAddress(lot.address)
        // Half the creators publish at some point. The other half never do.
        const silent = seed % 2 === 1
        const done: string[] = []
        let paidAtDefault: bigint | null = null
        let refunded = 0n

        for (let step = 0; step < STEPS; step++) {
            const action = pick(ACTIONS)
            const bidder = pick(bidders)
            const before = await snapshot()
            const [has, holds] = [before.quote.get(bidder)!, before.base.get(bidder)!]
            const impossible: Partial<Record<typeof action, boolean>> = {
                bid: has < 2n, sell: holds === 0n, refund: holds === 0n,
                publish: silent, 'pool fees': !lot.poolState.isMigrated,
            }
            if (impossible[action]) continue
            try {
                if (action === 'bid') await lot.bid(bidder, share(chance(0.3) ? has : has / 5n) || 1n)
                if (action === 'sell') await lot.sellBack(bidder, share(holds) || 1n)
                if (action === 'publish') await lot.publish(stranger)
                if (action === 'raise') await lot.collectRaise(stranger)
                if (action === 'fees') await lot.collectBidFees(stranger)
                if (action === 'pool fees') await lot.collectPoolFees(stranger)
                if (action === 'migrate') await lot.migrate(stranger)
                if (action === 'wait') chain.wait(1900n)
                if (action === 'default') await lot.declareDefault(stranger)
                if (action === 'refund') {
                    const amount = share(holds) || 1n
                    await lot.claimRefund(bidder, amount)
                    const refund = (await bank.balance(bidder.address)) - has
                    expect(refund).toBe((lot.state.refundTotal * amount) / lot.state.refundSupply)
                    refunded += refund
                }
                done.push(action)
            } catch (error) {
                if (!(error instanceof ProgramError)) throw error
                // A refused step must change nothing.
                expect(await snapshot(), `${action} failed but moved money`).toEqual(before)
            }

            const state = lot.state
            const creatorHas = await bank.balance(lot.creator.address)
            if (!state.keyPublished) expect(creatorHas, `paid without a key after ${done.join(', ')}`).toBe(0n)
            if (state.status === Status.Defaulted) {
                paidAtDefault ??= creatorHas
                expect(creatorHas).toBe(paidAtDefault)
                expect(amountIn(chain, vault)).toBe(state.refundTotal - refunded)
                // Whatever is still out there can be paid in full.
                const outstanding = (state.refundTotal * supplyOf(chain, lot.baseMint)) / state.refundSupply
                expect(amountIn(chain, vault)).toBeGreaterThanOrEqual(outstanding)
            }
            expect(supplyOf(chain, bank.mint)).toBe(total)
            expect(await bank.balance(stranger.address)).toBe(0n)
        }

        const end = lot.state
        for (const step of new Set(done)) tally(step)
        tally(end.status === Status.Defaulted ? 'ended in default' : end.keyPublished ? 'ended published' : 'ended waiting')
        if (refunded > 0n) tally('paid refunds')

        async function snapshot() {
            const quote = new Map<KeyPairSigner, bigint>(), base = new Map<KeyPairSigner, bigint>()
            for (const bidder of bidders) {
                quote.set(bidder, await bank.balance(bidder.address))
                base.set(bidder, await lot.tokens(bidder.address))
            }
            return { quote, base, creator: await bank.balance(lot.creator.address), vault: chain.exists(vault) ? amountIn(chain, vault) : 0n, state: lot.state }
        }
    })
}
