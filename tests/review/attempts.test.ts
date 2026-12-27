import { derivePositionNftAccount, deriveTokenVaultAddress } from '@meteora-ag/cp-amm-sdk'
import {
    deriveDbcEventAuthority, deriveDbcTokenVaultAddress, DYNAMIC_BONDING_CURVE_PROGRAM_ID, getCreateConfig2Instruction, type ConfigParameters,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getBurnInstruction, getMintDecoder, getMintToInstruction, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import { generateKeyPairSigner, isSome, lamports, type Address, type Instruction, type KeyPairSigner } from '@solana/kit'
import { beforeEach, describe, expect, test } from 'vitest'
import { Chain, ProgramError } from '../helpers/chain.js'
import * as client from '../helpers/client.js'
import { amountIn, Bank, supplyOf, TestLot, TSOL } from '../helpers/lot.js'

/** From the attack review: things that were tried and failed. Anchor's own errors first. */
const HAS_ONE = 2001, ADDRESS = 2012, DUPLICATE_MUTABLE = 2040

const swapAccounts = (instruction: Instruction, swaps: Record<Address, Address>): Instruction => ({
    ...instruction,
    accounts: instruction.accounts!.map((account) => ({ ...account, address: swaps[account.address] ?? account.address })),
})
const failure = (action: Promise<unknown>): Promise<ProgramError> =>
    action.then(() => { throw new Error('it went through') }, (error: unknown) => { if (error instanceof ProgramError) return error; throw error })

describe('attacks that do not work', () => {
    let chain: Chain, bank: Bank, stranger: KeyPairSigner
    beforeEach(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
        stranger = await chain.wallet()
    })

    /** Sends a config straight to Meteora, without the SDK's own checks. */
    const rawConfig = async (lot: TestLot, terms: ConfigParameters): Promise<Address> => {
        const config = await generateKeyPairSigner()
        const house = await client.houseAddress()
        await chain.send([getCreateConfig2Instruction({
            config, feeClaimer: house, leftoverReceiver: house, quoteMint: bank.mint, payer: lot.creator,
            eventAuthority: await deriveDbcEventAuthority(), program: DYNAMIC_BONDING_CURVE_PROGRAM_ID,
            configParameters: terms, transferFeeParameters: null,
        })], lot.creator)
        return config.address
    }

    test('sending SOL to the refund vault address first does not block a default', async () => {
        const lot = await TestLot.open(chain, bank)
        const holder = await lot.hammer()
        chain.svm.airdrop(await client.refundVaultAddress(lot.address), lamports(1n))
        chain.wait(3601n)
        await lot.declareDefault(stranger)
        await lot.claimRefund(holder, await lot.tokens(holder.address))

        const rich = await TestLot.open(chain, bank)
        await rich.hammer()
        chain.svm.airdrop(await client.refundVaultAddress(rich.address), lamports(5n * TSOL))
        chain.wait(3601n)
        await rich.declareDefault(stranger)
    })

    test('money sent to the vault and tokens burned early never leave the vault short', async () => {
        const lot = await TestLot.open(chain, bank)
        const [alice, bob] = [await bank.bidder(50n * TSOL), await bank.bidder(200n * TSOL)]
        await lot.bid(alice, 50n * TSOL)
        await lot.bid(bob, 200n * TSOL)
        const aliceTokens = await client.tokenAccount(alice.address, lot.baseMint)
        await chain.send([getBurnInstruction({ account: aliceTokens, mint: lot.baseMint, authority: alice, amount: (await lot.tokens(alice.address)) / 2n })], alice)
        chain.wait(3601n)
        await lot.declareDefault(stranger)
        const vault = await client.refundVaultAddress(lot.address)
        await chain.send([getMintToInstruction({ mint: bank.mint, token: vault, mintAuthority: bank.authority, amount: TSOL })], bank.authority)
        const { refundTotal, refundSupply } = lot.state
        for (const holder of [alice, bob]) await lot.claimRefund(holder, await lot.tokens(holder.address))
        const owed = (refundTotal * supplyOf(chain, lot.baseMint)) / refundSupply
        expect(amountIn(chain, vault)).toBeGreaterThanOrEqual(owed)
    })

    test('the same holds for wrapped SOL, where lamports are money', async () => {
        const WSOL = 'So11111111111111111111111111111111111111112' as Address
        if (!chain.exists(WSOL)) {
            const data = new Uint8Array(82)
            data[44] = 9
            data[45] = 1
            chain.setAccount(WSOL, TOKEN_PROGRAM_ADDRESS, data)
        }
        const native = new (Bank as unknown as new (chain: Chain, authority: KeyPairSigner, mint: Address) => Bank)(chain, bank.authority, WSOL)
        const lot = await TestLot.open(chain, native, { reserve: 10 })
        const holder = await chain.wallet(50n)
        await lot.bid(holder, 20n * TSOL)
        const vault = await client.refundVaultAddress(lot.address)
        chain.svm.airdrop(vault, lamports(3n * TSOL))
        chain.wait(3601n)
        await lot.declareDefault(stranger)
        const { refundTotal } = lot.state
        expect(refundTotal).toBe(amountIn(chain, vault))
        expect(refundTotal).toBeGreaterThan(10n * TSOL - 1n) // 7 raised, 0.08 fees, 3 donated less rent.
        await lot.claimRefund(holder, await lot.tokens(holder.address))
        expect(amountIn(chain, vault)).toBeGreaterThan(0n)
    })

    test('nobody can mint or freeze the lot token', async () => {
        const lot = await TestLot.open(chain, bank)
        const { mintAuthority, freezeAuthority } = getMintDecoder().decode(chain.data(lot.baseMint))
        expect([isSome(mintAuthority), isSome(freezeAuthority)]).toEqual([false, false])
    })

    test("one lot's key does not open another lot's DAMM v2 position", async () => {
        const mine = await TestLot.open(chain, bank)
        const theirs = await TestLot.open(chain, bank, { payout: mine.creator.address })
        for (const lot of [mine, theirs]) { await lot.hammer(); await lot.migrate(stranger) }
        await mine.publish()
        const [[myPosition], [position]] = [await mine.positions(), await theirs.positions()]
        const [myPool, pool] = [await client.dammPoolAddress(mine.state), await client.dammPoolAddress(theirs.state)]
        const [setupA, setupB, collect] = await client.collectPoolFees(mine.address, mine.state, stranger, myPosition!) as [Instruction, Instruction, Instruction]
        const swaps = {
            [myPosition!.address]: position!.address,
            [await derivePositionNftAccount(myPosition!.nftMint)]: await derivePositionNftAccount(position!.nftMint),
        }
        const poolSwaps = {
            [myPool]: pool,
            [await deriveTokenVaultAddress(mine.baseMint, myPool)]: await deriveTokenVaultAddress(theirs.baseMint, pool),
            [await deriveTokenVaultAddress(bank.mint, myPool)]: await deriveTokenVaultAddress(bank.mint, pool),
        }
        for (const change of [swaps, { ...swaps, ...poolSwaps }]) {
            // Meteora: the position belongs to another pool, then the pool to another mint.
            expect((await failure(chain.send([setupA, setupB, swapAccounts(collect, change)], stranger))).code).toBe(HAS_ONE)
        }
        // The other way round: their accounts, my lot as the signer.
        const [setupC, setupD, theirCollect] = await client.collectPoolFees(theirs.address, theirs.state, stranger, position!) as [Instruction, Instruction, Instruction]
        expect((await failure(chain.send([setupC, setupD, swapAccounts(theirCollect, { [theirs.address]: mine.address })], stranger))).code).toBe(ADDRESS)
    })

    test("Meteora's own vault as `any_base_account` moves nothing", async () => {
        const lot = await TestLot.open(chain, bank)
        await lot.hammer()
        chain.wait(3601n)
        const vault = await deriveDbcTokenVaultAddress(lot.pool, lot.baseMint)
        const before = amountIn(chain, vault)
        const [setup, declare] = await client.declareDefault(lot.address, lot.state, stranger) as [Instruction, Instruction]
        const mine = await client.tokenAccount(stranger.address, lot.baseMint)
        expect((await failure(chain.send([setup, swapAccounts(declare, { [mine]: vault })], stranger))).code).toBe(DUPLICATE_MUTABLE)
        expect(amountIn(chain, vault)).toBe(before)
        await lot.declareDefault(stranger)
    })

    test('vesting dates without vesting amounts never become a config', async () => {
        const lot = await TestLot.commit(chain, bank)
        const terms = client.houseTerms(100)
        for (const change of [{ frequency: 1n }, { cliffDurationFromMigrationTime: 1n }]) {
            const error = await failure(rawConfig(lot, { ...terms, lockedVesting: { ...terms.lockedVesting, ...change } }))
            expect(error.logs).toContain('InvalidVestingParameters')
        }
        await rawConfig(lot, terms) // The same call works when nothing is changed.
    })

    test('slot-based activation changes nothing for a bidder', async () => {
        const terms = { ...client.houseTerms(100), activationType: 0 }
        const lot = await TestLot.open(chain, bank, { terms })
        const holder = await lot.hammer()
        const control = await TestLot.open(chain, bank)
        const other = await control.hammer()
        expect(await lot.tokens(holder.address)).toBe(await control.tokens(other.address))
        await lot.migrate(stranger)
        await lot.publish()
        await lot.collectRaise()
        await lot.collectBidFees()
        await lot.collectPoolFees()
        expect(await bank.balance(lot.creator.address)).toBeGreaterThan(70n * TSOL)
    })
})
