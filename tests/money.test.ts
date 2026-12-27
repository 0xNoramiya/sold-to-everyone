import {
    getClaimCreatorTradingFeeInstruction, getCreatorWithdrawSurplusInstruction, getTransferPoolCreatorInstruction,
    getWithdrawMigrationFeeInstruction, DYNAMIC_BONDING_CURVE_PROGRAM_ID, deriveDbcTokenVaultAddress,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getCreateAssociatedTokenIdempotentInstruction, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import type { KeyPairSigner } from '@solana/kit'
import { beforeEach, describe, expect, test } from 'vitest'
import { Chain } from './helpers/chain.js'
import {
    curveAccounts, drawPreviews, openPreviews, publishAndCollect, refundVaultAddress, Status, tokenAccount,
    SOLD_TO_EVERYONE_ERROR__GRACE_NOT_OVER as GRACE_NOT_OVER,
    SOLD_TO_EVERYONE_ERROR__KEY_ALREADY_PUBLISHED as KEY_ALREADY_PUBLISHED,
    SOLD_TO_EVERYONE_ERROR__KEY_NOT_PUBLISHED as KEY_NOT_PUBLISHED,
    SOLD_TO_EVERYONE_ERROR__LOT_DEFAULTED as LOT_DEFAULTED,
    SOLD_TO_EVERYONE_ERROR__NOT_DEFAULTED as NOT_DEFAULTED,
    SOLD_TO_EVERYONE_ERROR__REFUND_TOO_SMALL as REFUND_TOO_SMALL,
    SOLD_TO_EVERYONE_ERROR__RESERVE_NOT_MET as RESERVE_NOT_MET,
    SOLD_TO_EVERYONE_ERROR__WRONG_MASTER_KEY as WRONG_MASTER_KEY,
} from './helpers/client.js'
import { DBC_ALREADY_WITHDRAWN, DBC_NOT_PERMITTED, DBC_UNAUTHORIZED, refuses } from './helpers/errors.js'
import { amountIn, Bank, supplyOf, TestLot, TSOL } from './helpers/lot.js'
import { buildTree, newMasterKey, pieceKey, proofFor, rootOf } from './helpers/sealer.js'

const TOKEN_INSUFFICIENT_FUNDS = 1
const ACCOUNT_IN_USE = 0
/** Anchor: the refund vault does not exist, because only a default creates it. */
const NO_SUCH_ACCOUNT = 3012

describe('no key, no money', () => {
    let chain: Chain, bank: Bank, lot: TestLot, stranger: KeyPairSigner
    beforeEach(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
        stranger = await chain.wallet()
        lot = await TestLot.open(chain, bank)
    })

    test('1. nothing is paid before the key is published, whatever the source', async () => {
        await lot.hammer()
        await refuses(lot.collectRaise(), KEY_NOT_PUBLISHED)
        await refuses(lot.collectBidFees(), KEY_NOT_PUBLISHED)
        await lot.migrate(stranger)
        await refuses(lot.collectPoolFees(), KEY_NOT_PUBLISHED)
        await refuses(lot.collectRaise(stranger), KEY_NOT_PUBLISHED)
        expect(await bank.balance(lot.creator.address)).toBe(0n)
    })

    test('2. the raise waits for the reserve, even with the key out', async () => {
        await lot.bid(await bank.bidder(90n * TSOL), 90n * TSOL)
        await lot.publish()
        await refuses(lot.collectRaise(), RESERVE_NOT_MET)
        // Fees on bids already made are the creator's once the work is free.
        await lot.collectBidFees()
        expect(await bank.balance(lot.creator.address)).toBe((90n * TSOL * 8n) / 1000n)
        await lot.hammer()
        await lot.collectRaise()
    })

    test("3. the creator's own wallet gets nothing from Meteora, at any point", async () => {
        const { creator } = lot
        const curve = await curveAccounts(lot.state)
        const shared = { eventAuthority: curve.eventAuthority, program: DYNAMIC_BONDING_CURVE_PROGRAM_ID, poolAuthority: curve.poolAuthority }
        const quoteAccount = await tokenAccount(creator.address, bank.mint)
        const baseAccount = await tokenAccount(creator.address, lot.baseMint)
        await chain.send([
            getCreateAssociatedTokenIdempotentInstruction({ payer: creator, owner: creator.address, mint: bank.mint, ata: quoteAccount }),
            getCreateAssociatedTokenIdempotentInstruction({ payer: creator, owner: creator.address, mint: lot.baseMint, ata: baseAccount }),
        ], creator)
        const quote = { tokenQuoteAccount: quoteAccount, quoteVault: curve.quoteVault, quoteMint: bank.mint, tokenQuoteProgram: TOKEN_PROGRAM_ADDRESS }
        const raise = getWithdrawMigrationFeeInstruction({ ...shared, ...quote, config: lot.config, virtualPool: lot.pool, sender: creator, flag: 1 })
        const surplus = getCreatorWithdrawSurplusInstruction({ ...shared, ...quote, config: lot.config, virtualPool: lot.pool, creator })
        const fees = getClaimCreatorTradingFeeInstruction({
            ...shared, pool: lot.pool, creator, tokenAAccount: baseAccount, tokenBAccount: quoteAccount, baseMint: lot.baseMint, quoteMint: bank.mint,
            baseVault: await deriveDbcTokenVaultAddress(lot.pool, lot.baseMint), quoteVault: curve.quoteVault,
            tokenBaseProgram: TOKEN_PROGRAM_ADDRESS, tokenQuoteProgram: TOKEN_PROGRAM_ADDRESS, maxBaseAmount: 0n, maxQuoteAmount: 2n ** 64n - 1n,
        })
        const takeBack = getTransferPoolCreatorInstruction({ ...shared, virtualPool: lot.pool, config: lot.config, creator, newCreator: stranger.address })
        const tryAll = async () => {
            await refuses(chain.send([raise], creator), DBC_NOT_PERMITTED)
            await refuses(chain.send([surplus], creator), DBC_UNAUTHORIZED)
            await refuses(chain.send([fees], creator), DBC_UNAUTHORIZED)
            await refuses(chain.send([takeBack], creator), DBC_UNAUTHORIZED)
        }
        await tryAll()
        await lot.hammer()
        // Meteora uses one code for "not finished" and "not your raise". The curve is finished
        // from here on, so from here on it can only mean the second.
        expect(lot.poolState.quoteReserve).toBeGreaterThanOrEqual(lot.configState.migrationQuoteThreshold)
        await tryAll()
        await lot.migrate(stranger)
        await tryAll()
        await lot.publish()
        await tryAll()
        expect(await bank.balance(creator.address)).toBe(0n)
    })

    test('4. the raise is paid once', async () => {
        await lot.hammer()
        await chain.send(await publishAndCollect(lot.address, lot.state, stranger, lot.masterKey), stranger)
        await refuses(lot.collectRaise(), DBC_ALREADY_WITHDRAWN)
        expect(await bank.balance(lot.creator.address)).toBe(70n * TSOL)
        await lot.collectBidFees()
        const paid = await bank.balance(lot.creator.address)
        await lot.collectBidFees()
        expect(await bank.balance(lot.creator.address)).toBe(paid)
    })

    test('5. a wrong master key is refused', async () => {
        await refuses(lot.publish(stranger, newMasterKey()), WRONG_MASTER_KEY)
        await refuses(lot.publish(stranger, new Uint8Array(32)), WRONG_MASTER_KEY)
        expect(lot.state.keyPublished).toBe(false)
        await lot.publish(stranger)
        await refuses(lot.publish(stranger), KEY_ALREADY_PUBLISHED)
    })
})

describe('a creator who mixes two keys', () => {
    test('5b. opens every preview, and is still refused with either key', async () => {
        const chain = await Chain.start()
        const bank = await Bank.open(chain)
        const honest = await TestLot.commit(chain, bank)
        const [one, two] = [newMasterKey(), newMasterKey()]
        // Same lot address, but the committed tree takes even pieces from one key and odd from the other.
        const lot = await TestLot.commit(chain, bank, {
            tamper: (address, pieces) =>
                rootOf(buildTree(Array.from({ length: pieces }, (_, i) => pieceKey(address, i, i % 2 ? two : one)))),
        })
        await lot.passDrawSlot()
        await chain.send(drawPreviews(lot.address), lot.creator)
        const keys = Array.from({ length: lot.sealed.pieces }, (_, i) => pieceKey(lot.bytes, i, i % 2 ? two : one))
        const tree = buildTree(keys)
        const previews = lot.state.drawn.map((index) => ({ index, key: keys[index]!, proof: proofFor(tree, index) }))
        for (const group of openPreviews(lot.address, previews)) await chain.send(group, lot.creator)
        expect(lot.state.opened).toBe(0b11_1111_1111)
        await lot.openBidding()
        for (const key of [one, two, honest.masterKey]) await refuses(lot.publish(lot.creator, key), WRONG_MASTER_KEY)
    })
})

describe('default and refunds', () => {
    let chain: Chain, bank: Bank, lot: TestLot, stranger: KeyPairSigner
    const GRACE = 3600n
    beforeEach(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
        stranger = await chain.wallet()
        lot = await TestLot.open(chain, bank, { grace: Number(GRACE) })
    })

    test('6. default needs a sale, silence and patience, in that order', async () => {
        await refuses(lot.declareDefault(stranger), RESERVE_NOT_MET)
        chain.wait(GRACE * 10n)
        await refuses(lot.declareDefault(stranger), RESERVE_NOT_MET)
        await lot.hammer()
        await refuses(lot.declareDefault(stranger), GRACE_NOT_OVER)
        chain.wait(GRACE)
        await refuses(lot.declareDefault(stranger), GRACE_NOT_OVER)
        await lot.publish()
        chain.wait(GRACE)
        await refuses(lot.declareDefault(stranger), KEY_ALREADY_PUBLISHED)
        // A late creator is still paid, as long as nobody declared the default first.
        await lot.collectRaise()
    })

    test('6b. the first second after the grace period is enough', async () => {
        await lot.hammer()
        chain.wait(GRACE + 1n)
        await lot.declareDefault(stranger)
        expect(lot.state.status).toBe(Status.Defaulted)
        await refuses(lot.declareDefault(stranger), ACCOUNT_IN_USE)
    })

    test('7. refunds pay the recorded rate, and the vault always covers them', async () => {
        const [alice, bob] = [await bank.bidder(60n * TSOL), await bank.bidder(200n * TSOL)]
        await lot.bid(alice, 60n * TSOL)
        await lot.bid(bob, 200n * TSOL)
        await refuses(lot.claimRefund(alice, 1_000_000n), NO_SUCH_ACCOUNT)
        chain.wait(GRACE + 1n)
        await lot.migrate(stranger)
        await lot.declareDefault(stranger)

        const { refundTotal, refundSupply } = lot.state
        const vault = await refundVaultAddress(lot.address)
        expect(refundTotal).toBe(amountIn(chain, vault))
        expect(refundSupply).toBe(supplyOf(chain, lot.baseMint))
        expect(refundTotal).toBeGreaterThan(70n * TSOL)

        let paid = 0n
        for (const [holder, share] of [[alice, 3n], [bob, 7n], [alice, 1n], [bob, 1n]] as const) {
            const amount = (await lot.tokens(holder.address)) / share
            const before = await bank.balance(holder.address)
            await lot.claimRefund(holder, amount)
            const refund = (await bank.balance(holder.address)) - before
            expect(refund).toBe((refundTotal * amount) / refundSupply)
            paid += refund
        }
        expect(amountIn(chain, vault)).toBe(refundTotal - paid)
        for (const holder of [alice, bob]) {
            expect(await lot.tokens(holder.address)).toBe(0n)
            await refuses(lot.claimRefund(holder, 1_000_000_000n), TOKEN_INSUFFICIENT_FUNDS)
        }
        await refuses(lot.claimRefund(alice, 1n), REFUND_TOO_SMALL)
        expect(lot.state).toMatchObject({ refundTotal, refundSupply })
    })

    test('8. a key published after default frees the work and pays nothing', async () => {
        await lot.hammer()
        await lot.migrate(stranger)
        chain.wait(GRACE + 1n)
        await lot.declareDefault(stranger)
        await lot.publish()
        expect(lot.state.keyPublished).toBe(true)
        await refuses(lot.collectRaise(), LOT_DEFAULTED)
        await refuses(lot.collectBidFees(), LOT_DEFAULTED)
        await refuses(lot.collectPoolFees(), LOT_DEFAULTED)
        expect(await bank.balance(lot.creator.address)).toBe(0n)
    })

    test('refunds are only for defaulted lots', async () => {
        const holder = await lot.hammer()
        await refuses(lot.claimRefund(holder, 1_000_000_000n), NO_SUCH_ACCOUNT)
        // Even if a vault could be conjured at the right address, the lot itself says no.
        const vault = await refundVaultAddress(lot.address)
        const copy = await tokenAccount(holder.address, bank.mint)
        chain.setAccount(vault, TOKEN_PROGRAM_ADDRESS, chain.data(copy))
        await refuses(lot.claimRefund(holder, 1_000_000_000n), NOT_DEFAULTED)
    })
})
