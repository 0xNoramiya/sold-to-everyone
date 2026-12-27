import { beforeAll, describe, expect, test } from 'vitest'
import { Chain, type Sent } from './helpers/chain.js'
import { dammPoolAddress, drawPreviews, publishAndCollect, Status } from './helpers/client.js'
import { amountIn, Bank, TestLot, TSOL } from './helpers/lot.js'
import { bytesToHex, cipherRoot, matchesKeyRoot, unpack, unseal } from './helpers/sealer.js'
import { CpAmm } from '@meteora-ag/cp-amm-sdk'
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import type { KeyPairSigner } from '@solana/kit'

const close = (actual: bigint, expected: number, digits = 2) => expect(Number(actual) / 1e9).toBeCloseTo(expected, digits)

describe('one lot, from sealed to free', () => {
    let chain: Chain, bank: Bank, lot: TestLot
    let alice: KeyPairSigner, bob: KeyPairSigner, stranger: KeyPairSigner
    const measured: Record<string, Sent> = {}

    beforeAll(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
        alice = await bank.bidder(200n * TSOL)
        bob = await bank.bidder(200n * TSOL)
        stranger = await chain.wallet()
        lot = await TestLot.commit(chain, bank, { reserve: 100 })
    })

    test('the chain picks ten previews, and anyone can repeat the draw', async () => {
        await lot.passDrawSlot()
        measured.draw = await chain.send(drawPreviews(lot.address), stranger)
        expect(lot.state.status).toBe(Status.Drawn)
        expect(lot.state.drawn).toEqual(lot.expectedDraw)
        expect(new Set(lot.state.drawn).size).toBe(10)
    })

    test('the creator opens the previews and the pool', async () => {
        await lot.openPreviews()
        expect(lot.state.opened).toBe(0b11_1111_1111)
        measured.openBidding = await lot.openBidding()
        expect(lot.state).toMatchObject({ status: Status.Open, pool: lot.pool, config: lot.config, baseMint: lot.baseMint })
        expect(lot.poolState.creator).toBe(lot.address)
        expect(measured.openBidding.bytes).toBeLessThan(1232)
    })

    test('a bidder can change their mind', async () => {
        await lot.bid(alice, 40n * TSOL)
        const before = await bank.balance(alice.address)
        await lot.sellBack(alice, await lot.tokens(alice.address))
        close((await bank.balance(alice.address)) - before, 39.2)
    })

    test('the last bid spends only what is needed', async () => {
        measured.bid = await lot.bid(alice, 60n * TSOL)
        const before = await bank.balance(bob.address)
        await lot.bid(bob, 100n * TSOL)
        close(before - (await bank.balance(bob.address)), 41.01)
        // Meteora rounds the last bid up, so the reserve can be over by a lamport.
        expect(lot.poolState.quoteReserve - 100n * TSOL).toBeLessThanOrEqual(1n)
        expect(lot.poolState.quoteReserve).toBeGreaterThanOrEqual(100n * TSOL)
        expect(lot.poolState.finishCurveTimestamp).toBe(chain.now)
    })

    test('key out, creator paid, in one transaction', async () => {
        const before = await bank.balance(lot.creator.address)
        measured.publishAndCollect = await chain.send(
            await publishAndCollect(lot.address, lot.state, stranger, lot.masterKey),
            stranger,
        )
        expect(bytesToHex(new Uint8Array(lot.state.masterKey))).toBe(bytesToHex(lot.masterKey))
        expect((await bank.balance(lot.creator.address)) - before).toBe(70n * TSOL)

        measured.collectBidFees = await lot.collectBidFees(stranger)
        close((await bank.balance(lot.creator.address)) - before - 70n * TSOL, 1.44)
    })

    test('a stranger migrates the pool, and the lot owns all of its liquidity', async () => {
        measured.migrate = await lot.migrate(stranger)
        const positions = await lot.positions()
        expect(positions).toHaveLength(1)
        expect(positions[0]!.permanentLockedLiquidity).toBeGreaterThan(0n)
        expect(positions[0]!.unlockedLiquidity).toBe(0n)
        expect(positions[0]!.vestedLiquidity).toBe(0n)
    })

    test('trades after the sale pay the creator', async () => {
        const before = await bank.balance(lot.creator.address)
        const cpAmm = new CpAmm(chain.rpc as never)
        const pool = await dammPoolAddress(lot.state)
        const poolState = await cpAmm.fetchPoolState(pool)
        close(amountIn(chain, poolState.tokenBVault), 29.94)
        for (const [input, output, amount] of [
            [bank.mint, lot.baseMint, 10n * TSOL],
            [lot.baseMint, bank.mint, await lot.tokens(alice.address)],
        ] as const) {
            const { instructions } = await cpAmm.swap({
                payer: alice, pool, poolState,
                inputTokenMint: input, outputTokenMint: output, amountIn: amount, minimumAmountOut: 1n,
                tokenAMint: lot.baseMint, tokenBMint: bank.mint, tokenAVault: poolState.tokenAVault, tokenBVault: poolState.tokenBVault,
                tokenAProgram: TOKEN_PROGRAM_ADDRESS, tokenBProgram: TOKEN_PROGRAM_ADDRESS, referralTokenAccount: null,
            } as never)
            await chain.send(instructions, alice)
        }
        measured.collectPoolFees = await lot.collectPoolFees(stranger)
        expect(await bank.balance(lot.creator.address)).toBeGreaterThan(before)
    })

    test('anyone can decrypt the work, byte for byte', () => {
        const state = lot.state
        const key = new Uint8Array(state.masterKey)
        expect(bytesToHex(cipherRoot(lot.sealed.ciphers))).toBe(bytesToHex(new Uint8Array(state.cipherRoot)))
        expect(matchesKeyRoot(lot.bytes, state.pieces, key, new Uint8Array(state.keyRoot))).toBe(true)
        const stream = unseal(lot.sealed.ciphers, lot.bytes, key)
        expect(bytesToHex(stream)).toBe(bytesToHex(lot.stream))
        expect(unpack(stream).map(({ path }) => path)).toEqual(['LICENSE', 'book/chapter-1.txt'])
    })

    test('measurements', () => {
        console.log(Object.fromEntries(Object.entries(measured).map(([name, { bytes, units }]) => [name, { bytes, units }])))
    })
})
