import { CpAmm, deriveTokenVaultAddress } from '@meteora-ag/cp-amm-sdk'
import { DynamicBondingCurveClient, SwapMode } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import type { KeyPairSigner } from '@solana/kit'
import { beforeEach, describe, expect, test } from 'vitest'
import { Chain } from '../helpers/chain.js'
import { dammPoolAddress, tokenAccount } from '../helpers/client.js'
import { Bank, TestLot, TSOL } from '../helpers/lot.js'
import { sol } from './curves.js'

/** Not bugs in the program. These tests put numbers on what the design allows. */
describe('what the design allows', () => {
    let chain: Chain, bank: Bank
    beforeEach(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
    })

    const dump = async (lot: TestLot, seller: KeyPairSigner, amountIn: bigint) => {
        const pool = await dammPoolAddress(lot.state)
        const { instructions } = await new CpAmm(chain.rpc).swap({
            payer: seller, pool, amountIn, minimumAmountOut: 0n, referralTokenAccount: null,
            inputTokenMint: lot.baseMint, outputTokenMint: bank.mint, tokenAMint: lot.baseMint, tokenBMint: bank.mint,
            tokenAVault: await deriveTokenVaultAddress(lot.baseMint, pool), tokenBVault: await deriveTokenVaultAddress(bank.mint, pool),
            tokenAProgram: TOKEN_PROGRAM_ADDRESS, tokenBProgram: TOKEN_PROGRAM_ADDRESS,
        })
        return chain.send(instructions, seller)
    }

    test('a default on house terms: what one bidder who paid for everything gets back', async () => {
        const results: { soldToPool: string; back: number }[] = []
        for (const percent of [0n, 5n, 10n, 12n, 15n, 20n, 30n]) {
            const lot = await TestLot.open(chain, bank)
            const room = await lot.hammer()
            chain.wait(3601n)
            await lot.declareDefault(room)
            await lot.migrate(room)
            const before = await bank.balance(room.address)
            const tokens = await lot.tokens(room.address)
            if (percent) await dump(lot, room, (tokens * percent) / 100n)
            await lot.claimRefund(room, await lot.tokens(room.address))
            results.push({ soldToPool: `${percent}%`, back: sol((await bank.balance(room.address)) - before) })
        }
        console.table(results)
        const best = Math.max(...results.map(({ back }) => back))
        expect(results[0]!.back).toBeLessThan(59)
        expect(best).toBeLessThan(63)
    })

    test('a creator who bought first sells into the DAMM v2 pool before any key', async () => {
        const results: { first: number; profit: number }[] = []
        for (const first of [1, 3, 5, 7]) {
            const lot = await TestLot.open(chain, bank)
            await bank.give(lot.creator.address, 100n * TSOL)
            await lot.bid(lot.creator, BigInt(first) * TSOL)
            const room = await lot.hammer()
            await lot.migrate(room)
            await dump(lot, lot.creator, await lot.tokens(lot.creator.address))
            expect(lot.state.keyPublished).toBe(false)
            results.push({ first, profit: sol((await bank.balance(lot.creator.address)) - 100n * TSOL) })
        }
        console.table(results)
    })

    test('a site can name the creator as referrer, and Meteora pays them before any key', async () => {
        const lot = await TestLot.open(chain, bank)
        await bank.give(lot.creator.address, 1n)
        const bidder = await bank.bidder(200n * TSOL)
        const { instructions } = await new DynamicBondingCurveClient(chain.rpc).pool.swap2({
            swapMode: SwapMode.PartialFill, swapBaseForQuote: false, amountIn: 200n * TSOL, minimumAmountOut: 0n,
            owner: bidder, pool: lot.pool, referralTokenAccount: await tokenAccount(lot.creator.address, bank.mint),
        })
        await chain.send(instructions, bidder)
        const paid = (await bank.balance(lot.creator.address)) - 1n
        console.log('referral on a 100 SOL lot:', sol(paid))
        expect(lot.state.keyPublished).toBe(false)
        expect(paid).toBeGreaterThan(0n)
        expect(paid).toBeLessThan(TSOL / 20n)
    })
})
