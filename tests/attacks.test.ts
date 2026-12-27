import {
    deriveDbcTokenVaultAddress, getVirtualPoolDecoder, getVirtualPoolEncoder,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import { generateKeyPairSigner, type Address, type Instruction, type KeyPairSigner } from '@solana/kit'
import { beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { Chain } from './helpers/chain.js'
import * as client from './helpers/client.js'
import { refuses } from './helpers/errors.js'
import { amountIn, Bank, TestLot, TSOL } from './helpers/lot.js'
import { newMasterKey } from './helpers/sealer.js'

const code = (name: string): number => (client as unknown as Record<string, number>)[`SOLD_TO_EVERYONE_ERROR__${name}`]!
/** Anchor's own errors. */
const HAS_ONE = 2001, ADDRESS = 2012, WRONG_TOKEN_MINT = 2014, WRONG_TOKEN_OWNER = 2015, WRONG_TYPE = 3002, WRONG_OWNER = 3007
const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN' as Address

/** The same instruction with some accounts swapped for others. */
const swapAccounts = (instruction: Instruction, swaps: Record<Address, Address>): Instruction => ({
    ...instruction,
    accounts: instruction.accounts!.map((account) => ({ ...account, address: swaps[account.address] ?? account.address })),
})

describe('committing', () => {
    let chain: Chain, bank: Bank
    beforeAll(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
    })
    const good = { payout: DBC, manifestHash: newMasterKey(), keyRoot: newMasterKey(), cipherRoot: newMasterKey(), pieces: 64, pieceSize: 1024, quoteMint: DBC, reserve: 1n, raisePercent: 70, graceSeconds: 3600 }
    const DAY = 86_400
    test.each([
        ['63 pieces', { pieces: 63 }, 'BAD_PIECE_COUNT'], ['513 pieces', { pieces: 513 }, 'BAD_PIECE_COUNT'],
        ['2 KiB pieces', { pieceSize: 2048 }, 'BAD_PIECE_SIZE'], ['no pieces', { pieceSize: 0 }, 'BAD_PIECE_SIZE'],
        ['59 minutes of grace', { graceSeconds: 3599 }, 'BAD_GRACE'], ['over 30 days of grace', { graceSeconds: 30 * DAY + 1 }, 'BAD_GRACE'],
        ['no reserve', { reserve: 0n }, 'BAD_RESERVE'], ['no raise', { raisePercent: 0 }, 'BAD_RAISE'], ['a raise over 75 percent', { raisePercent: 76 }, 'BAD_RAISE'],
    ])('refuses %s', async (_, change, error) => {
        const { instructions } = await client.createLot({ creator: bank.authority, payer: bank.authority, args: { ...good, lotId: 1n, ...change } })
        await refuses(chain.send(instructions, bank.authority), code(error))
    })
    test('accepts the edges', async () => {
        for (const [lotId, change] of [[1n, { pieces: 512, pieceSize: 65536, graceSeconds: 30 * DAY, raisePercent: 75 }], [2n, { raisePercent: 1 }]] as const) {
            const { instructions } = await client.createLot({ creator: bank.authority, payer: bank.authority, args: { ...good, lotId, ...change } })
            await chain.send(instructions, bank.authority)
        }
    })
})

describe('the draw', () => {
    let chain: Chain, bank: Bank, lot: TestLot, stranger: KeyPairSigner
    beforeEach(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
        stranger = await chain.wallet()
        lot = await TestLot.commit(chain, bank)
    })
    const draw = () => chain.send(client.drawPreviews(lot.address), stranger)

    test('has to wait for its slot', async () => {
        await lot.passDrawSlot({ newest: lot.state.targetSlot - 1n })
        await refuses(draw(), code('DRAW_TOO_EARLY'))
    })

    test('comes out the same whenever it is called', async () => {
        const target = lot.state.targetSlot
        const missing = [target, target + 1n] // Skipped slots: the draw must use target + 2 every time.
        const before = chain.data(lot.address)
        const results: number[][] = []
        for (const newest of [target + 2n, target + 3n, target + 200n, target + 501n]) {
            chain.setAccount(lot.address, client.SOLD_TO_EVERYONE_PROGRAM_ADDRESS, before)
            await lot.passDrawSlot({ newest, missing, count: 512 })
            await draw()
            results.push([...lot.state.drawn])
        }
        for (const result of results) expect(result).toEqual(lot.expectedDraw)
    })

    test('voids the lot once its slot has aged out, and a void lot stays void', async () => {
        const target = lot.state.targetSlot
        await lot.passDrawSlot({ newest: target + 512n, count: 512 }) // The oldest entry is target + 1.
        await draw()
        expect(lot.state.status).toBe(client.Status.Void)
        await lot.passDrawSlot()
        await refuses(draw(), code('NOT_WAITING_FOR_DRAW'))
        await refuses(chain.send(client.openPreviews(lot.address, lot.previews())[0]!, stranger), code('NOT_DRAWN'))
        await refuses(lot.openBidding(), code('NOT_DRAWN'))
        await lot.publish(stranger) // It can still be given away.
    })

    test('ignores a fake SlotHashes', async () => {
        await lot.passDrawSlot()
        const fake = await generateKeyPairSigner()
        chain.setAccount(fake.address, 'Sysvar1111111111111111111111111111111111111' as Address, chain.data(client.SLOT_HASHES_ADDRESS))
        const [instruction] = client.drawPreviews(lot.address)
        await refuses(chain.send([swapAccounts(instruction!, { [client.SLOT_HASHES_ADDRESS]: fake.address })], stranger), ADDRESS)
    })

    test('cannot be repeated, and only drawn pieces open', async () => {
        await refuses(chain.send(client.openPreviews(lot.address, lot.previews())[0]!, stranger), code('NOT_DRAWN'))
        await lot.passDrawSlot()
        await draw()
        await refuses(draw(), code('NOT_WAITING_FOR_DRAW'))

        const [first, second] = lot.previews()
        const open = (preview: client.PreviewProof) => chain.send(client.openPreviews(lot.address, [preview])[0]!, stranger)
        const undrawn = Array.from({ length: 11 }, (_, i) => i).find((i) => !lot.state.drawn.includes(i))!
        await refuses(open({ ...first!, index: undrawn }), code('PIECE_NOT_DRAWN'))
        await refuses(open({ ...first!, key: second!.key }), code('WRONG_PIECE_KEY'))
        await refuses(open({ ...first!, proof: first!.proof.slice(1) }), code('WRONG_PIECE_KEY'))
        await refuses(open({ ...first!, proof: [...first!.proof, new Uint8Array(32)] }), code('WRONG_PIECE_KEY'))
        await open(first!)
        await refuses(open(first!), code('PREVIEW_ALREADY_OPEN'))
        await refuses(lot.openBidding(), code('PREVIEWS_MISSING'))
    })
})

describe('opening bidding', () => {
    let chain: Chain, bank: Bank, lot: TestLot, opening: Awaited<ReturnType<TestLot['openingInstructions']>>
    let openAlone: Instruction, sniper: KeyPairSigner

    beforeEach(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
        sniper = await bank.bidder(10n * TSOL)
        lot = await TestLot.commit(chain, bank)
        await lot.passDrawSlot()
        await chain.send(client.drawPreviews(lot.address), lot.creator)
        await lot.openPreviews()
        lot.config = await lot.createConfig()
        opening = await lot.openingInstructions(lot.config)
        lot.pool = opening.pool
        lot.baseMint = opening.baseMint
        openAlone = opening.instructions.at(-1)!
    })
    const createAndTransfer = () => chain.send(opening.instructions.slice(0, -1), lot.creator)

    test('fails if somebody traded first, even if they sold everything again', async () => {
        await createAndTransfer()
        await lot.bid(sniper, TSOL)
        await refuses(chain.send([openAlone], lot.creator), code('POOL_ALREADY_TRADED'))
        await lot.sellBack(sniper, await lot.tokens(sniper.address))
        await refuses(chain.send([openAlone], lot.creator), code('POOL_ALREADY_TRADED'))
    })

    test('fails while the creator still holds the pool', async () => {
        await chain.send(opening.instructions.slice(0, -2), lot.creator)
        await refuses(chain.send([openAlone], lot.creator), code('POOL_NOT_OWNED_BY_LOT'))
    })

    test('fails with a pool or config that Meteora does not own', async () => {
        await createAndTransfer()
        for (const real of [lot.pool, lot.config]) {
            const fake = await generateKeyPairSigner()
            chain.setAccount(fake.address, client.SOLD_TO_EVERYONE_PROGRAM_ADDRESS, chain.data(real))
            await refuses(chain.send([swapAccounts(openAlone, { [real]: fake.address })], lot.creator), WRONG_OWNER)
        }
        await refuses(chain.send([swapAccounts(openAlone, { [lot.pool]: lot.config })], lot.creator), WRONG_TYPE)
        await refuses(chain.send([swapAccounts(openAlone, { [lot.config]: lot.pool })], lot.creator), WRONG_TYPE)
    })

    test('fails with an honest config that is not the one behind the pool', async () => {
        await createAndTransfer()
        const twin = await lot.createConfig()
        await refuses(chain.send([swapAccounts(openAlone, { [lot.config]: twin })], lot.creator), code('POOL_CONFIG_MISMATCH'))
    })

    test('fails for a migrated or funded pool', async () => {
        await createAndTransfer()
        const data = chain.data(lot.pool)
        const pool = getVirtualPoolDecoder().decode(data)
        for (const change of [{ isMigrated: 1 }, { quoteReserve: 1n }, { hasSwap: 1 }]) {
            const encoded = getVirtualPoolEncoder().encode({ ...pool, poolState: { ...pool.poolState, ...change } })
            chain.setAccount(lot.pool, DBC, new Uint8Array(encoded))
            await refuses(chain.send([openAlone], lot.creator), code('POOL_ALREADY_TRADED'))
        }
    })

    test('fails for anyone but the creator', async () => {
        await createAndTransfer()
        const forged = { ...openAlone, accounts: openAlone.accounts!.map((account) => (account.address === lot.creator.address ? { ...account, address: sniper.address, signer: sniper } : account)) }
        await refuses(chain.send([forged], sniper), HAS_ONE)
    })

    test('fails once the key is out, and works only once', async () => {
        await chain.send(opening.instructions, lot.creator)
        await refuses(chain.send([openAlone], lot.creator), code('NOT_DRAWN'))

        const free = await TestLot.commit(chain, bank)
        await free.passDrawSlot()
        await chain.send(client.drawPreviews(free.address), free.creator)
        await free.openPreviews()
        await free.publish()
        await refuses(free.openBidding(), code('KEY_ALREADY_PUBLISHED'))
    })
})

describe('a thief at the till', () => {
    let chain: Chain, bank: Bank, lot: TestLot, other: TestLot, thief: KeyPairSigner

    beforeEach(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
        thief = await bank.bidder(TSOL)
        lot = await TestLot.open(chain, bank)
        other = await TestLot.open(chain, bank)
        await lot.hammer()
        await other.hammer()
        await lot.publish()
    })

    test('cannot point a payout at their own account', async () => {
        const payout = await client.tokenAccount(lot.creator.address, bank.mint)
        const loot = await client.tokenAccount(thief.address, bank.mint)
        for (const build of [client.collectRaise, client.collectBidFees]) {
            const instruction = (await build(lot.address, lot.state, thief)).at(-1)!
            const setup = (await build(lot.address, lot.state, thief)).slice(0, -1)
            await refuses(chain.send([...setup, swapAccounts(instruction, { [payout]: loot })], thief), WRONG_TOKEN_OWNER)
            await refuses(chain.send([...setup, swapAccounts(instruction, { [payout]: loot, [lot.creator.address]: thief.address })], thief), ADDRESS)
        }
        expect(amountIn(chain, loot)).toBe(TSOL)
    })

    test("cannot use one lot's key to open another lot's till", async () => {
        const [mine, theirs] = [lot.state, other.state]
        const [setup, instruction] = await client.collectRaise(lot.address, mine, thief) as [Instruction, Instruction]
        await refuses(chain.send([setup, swapAccounts(instruction, { [mine.pool]: theirs.pool, [await vault(lot)]: await vault(other) })], thief), code('POOL_NOT_OWNED_BY_LOT'))
        await refuses(chain.send([setup, swapAccounts(instruction, { [mine.config]: theirs.config })], thief), code('POOL_CONFIG_MISMATCH'))
        // Meteora itself refuses a vault from another pool.
        await refuses(chain.send([setup, swapAccounts(instruction, { [await vault(lot)]: await vault(other) })], thief), HAS_ONE)
    })

    test('cannot collect for a lot that never opened', async () => {
        const unopened = await TestLot.commit(chain, bank, { payout: lot.creator.address })
        const instructions = await client.collectRaise(lot.address, lot.state, thief)
        await refuses(chain.send(instructions.map((instruction) => swapAccounts(instruction, { [lot.address]: unopened.address })), thief), code('NOT_OPEN'))
    })

    test('gains nothing from calling every open instruction', async () => {
        await lot.collectRaise(thief)
        await lot.collectBidFees(thief)
        await lot.migrate(thief)
        await lot.collectPoolFees(thief)
        chain.wait(3601n)
        await other.declareDefault(thief)
        await other.publish(thief)
        expect(await bank.balance(thief.address)).toBe(TSOL)
        expect(await lot.tokens(thief.address)).toBe(0n)
        expect(await other.tokens(thief.address)).toBe(0n)
        expect(await bank.balance(lot.creator.address)).toBeGreaterThan(70n * TSOL)
    })

    test("cannot be refunded from somebody else's vault or tokens", async () => {
        chain.wait(3601n)
        await other.declareDefault(thief)
        const holder = await other.hammer().catch(() => null)
        expect(holder).toBeNull() // Nobody can bid on a finished curve.
        const instructions = await client.claimRefund(other.address, other.state, thief, 1_000_000_000n)
        const claim = instructions.at(-1)!
        const mine = await client.tokenAccount(thief.address, other.baseMint)
        // Another holder's tokens, without their signature.
        const theirs = await client.tokenAccount(other.bidders[0]!.address, other.baseMint)
        await refuses(chain.send([instructions[0]!, swapAccounts(claim, { [mine]: theirs })], thief), WRONG_TOKEN_OWNER)
        // The thief's own tokens, but of a different coin.
        const wrongCoin = await lot.emptyAccount(thief)
        await refuses(chain.send([instructions[0]!, swapAccounts(claim, { [mine]: wrongCoin })], thief), WRONG_TOKEN_MINT)
    })

    const vault = (of: TestLot) => deriveDbcTokenVaultAddress(of.pool, bank.mint)
})
