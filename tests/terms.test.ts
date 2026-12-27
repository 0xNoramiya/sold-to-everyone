import { getPoolConfigEncoder, type PoolConfig } from '@meteora-ag/dynamic-bonding-curve-sdk'
import type { Address } from '@solana/kit'
import { beforeAll, describe, expect, test } from 'vitest'
import { Chain } from './helpers/chain.js'
import * as client from './helpers/client.js'
import { refuses } from './helpers/errors.js'
import { Bank, TestLot, TSOL } from './helpers/lot.js'

const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN' as Address

type Change = (config: PoolConfig) => Partial<PoolConfig>
const baseFee = (change: object): Change => ({ poolFees }) => ({ poolFees: { ...poolFees, baseFee: { ...poolFees.baseFee, ...change } } })
const locked = (change: object): Change => ({ lockedVestingConfig }) => ({ lockedVestingConfig: { ...lockedVestingConfig, ...change } })
const vesting = (side: 'creatorLiquidityVestingInfo' | 'partnerLiquidityVestingInfo', change: object): Change => (config) => ({ [side]: { ...config[side], ...change } })
const E = client

/** One line for every field that `terms::check` looks at, and the one error it must give. */
const changes: [field: string, change: Change, code: number][] = [
    ['fee_claimer', () => ({ feeClaimer: DBC }), E.SOLD_TO_EVERYONE_ERROR__TERMS_FEE_CLAIMER],
    ['leftover_receiver', () => ({ leftoverReceiver: DBC }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LEFTOVER_RECEIVER],
    ['base_fee.cliff_fee_numerator', baseFee({ cliffFeeNumerator: 500_000_000n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_BID_FEE],
    ['base_fee.base_fee_mode', baseFee({ baseFeeMode: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_BID_FEE],
    ['base_fee.first_factor', baseFee({ firstFactor: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_BID_FEE],
    ['base_fee.second_factor', baseFee({ secondFactor: 1n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_BID_FEE],
    ['base_fee.third_factor', baseFee({ thirdFactor: 1n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_BID_FEE],
    ['dynamic_fee', ({ poolFees }) => ({ poolFees: { ...poolFees, dynamicFee: { ...poolFees.dynamicFee, initialized: 1 } } }), E.SOLD_TO_EVERYONE_ERROR__TERMS_DYNAMIC_FEE],
    ['enable_first_swap_with_min_fee', () => ({ enableFirstSwapWithMinFee: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_FIRST_SWAP],
    ['pool_creation_fee', () => ({ poolCreationFee: 1_000_000n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_CREATION_FEE],
    ['transfer_fee_basis_points', () => ({ transferFeeBasisPoints: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_TRANSFER_FEE],
    ['transfer_fee_flag', () => ({ transferFeeFlag: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_TRANSFER_FEE],
    ['collect_fee_mode', () => ({ collectFeeMode: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_COLLECT_FEE_MODE],
    ['creator_trading_fee_percentage', () => ({ creatorTradingFeePercentage: 99 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_CREATOR_TRADING_FEE],
    ['token_type', () => ({ tokenType: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_TOKEN_TYPE],
    ['token_update_authority', () => ({ tokenUpdateAuthority: 0 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_TOKEN_AUTHORITY],
    ['migration_quote_threshold', () => ({ migrationQuoteThreshold: 99n * TSOL }), E.SOLD_TO_EVERYONE_ERROR__TERMS_RESERVE],
    ['migration_fee_percentage', () => ({ migrationFeePercentage: 71 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_RAISE],
    ['creator_migration_fee_percentage', () => ({ creatorMigrationFeePercentage: 99 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_CREATOR_RAISE_SHARE],
    ['migration_option', () => ({ migrationOption: 0 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_MIGRATION_OPTION],
    ['migration_fee_option', () => ({ migrationFeeOption: 2 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_MIGRATION_FEE_OPTION],
    ['migrated_collect_fee_mode', () => ({ migratedCollectFeeMode: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_POOL_FEE],
    ['migrated_dynamic_fee', () => ({ migratedDynamicFee: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_POOL_FEE],
    ['migrated_pool_fee_bps', () => ({ migratedPoolFeeBps: 1000 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_POOL_FEE],
    ['migrated_pool_base_fee_mode', () => ({ migratedPoolBaseFeeMode: 3 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_POOL_FEE],
    ['migrated_compounding_fee_bps', () => ({ migratedCompoundingFeeBps: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_POOL_FEE],
    ['creator_permanent_locked_liquidity_percentage', () => ({ creatorPermanentLockedLiquidityPercentage: 99 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LIQUIDITY],
    ['creator_liquidity_percentage', () => ({ creatorLiquidityPercentage: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LIQUIDITY],
    ['partner_permanent_locked_liquidity_percentage', () => ({ partnerPermanentLockedLiquidityPercentage: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LIQUIDITY],
    ['partner_liquidity_percentage', () => ({ partnerLiquidityPercentage: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LIQUIDITY],
    ['creator_liquidity_vesting_info.is_initialized', vesting('creatorLiquidityVestingInfo', { isInitialized: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LIQUIDITY_VESTING],
    ['creator_liquidity_vesting_info.vesting_percentage', vesting('creatorLiquidityVestingInfo', { vestingPercentage: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LIQUIDITY_VESTING],
    ['partner_liquidity_vesting_info.is_initialized', vesting('partnerLiquidityVestingInfo', { isInitialized: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LIQUIDITY_VESTING],
    ['partner_liquidity_vesting_info.vesting_percentage', vesting('partnerLiquidityVestingInfo', { vestingPercentage: 1 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_LIQUIDITY_VESTING],
    ['locked_vesting.amount_per_period', locked({ amountPerPeriod: 1n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_VESTING],
    ['locked_vesting.number_of_period', locked({ numberOfPeriod: 1n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_VESTING],
    ['locked_vesting.cliff_unlock_amount', locked({ cliffUnlockAmount: 1n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_VESTING],
    ['sqrt_start_price', ({ sqrtStartPrice }) => ({ sqrtStartPrice: sqrtStartPrice / 2n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_STEEP_CURVE],
    ['migration_sqrt_price', ({ migrationSqrtPrice }) => ({ migrationSqrtPrice: migrationSqrtPrice * 2n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_STEEP_CURVE],
    ['curve', ({ curve }) => ({ curve: curve.map((point, i) => (i === 0 ? { ...point, sqrtPrice: point.sqrtPrice - 1n } : point)) }), E.SOLD_TO_EVERYONE_ERROR__TERMS_CURVE_SHAPE],
    ['token_decimal', () => ({ tokenDecimal: 9 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_SUPPLY],
    ['fixed_token_supply_flag', () => ({ fixedTokenSupplyFlag: 0 }), E.SOLD_TO_EVERYONE_ERROR__TERMS_SUPPLY],
    ['pre_migration_token_supply', ({ preMigrationTokenSupply }) => ({ preMigrationTokenSupply: preMigrationTokenSupply * 2n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_SUPPLY],
    ['post_migration_token_supply', ({ postMigrationTokenSupply }) => ({ postMigrationTokenSupply: postMigrationTokenSupply - 1n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_SUPPLY],
    ['swap_base_amount', ({ swapBaseAmount }) => ({ swapBaseAmount: swapBaseAmount / 2n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_SUPPLY],
    ['migration_base_threshold', () => ({ migrationBaseThreshold: 0n }), E.SOLD_TO_EVERYONE_ERROR__TERMS_SUPPLY],
    ['quote_mint', () => ({ quoteMint: DBC }), E.SOLD_TO_EVERYONE_ERROR__WRONG_QUOTE_MINT],
]

describe('a config that breaks one house term cannot open a lot', () => {
    let chain: Chain, bank: Bank, lot: TestLot
    let honest: PoolConfig
    let openAlone: Awaited<ReturnType<TestLot['openingInstructions']>>['instructions']

    beforeAll(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
        lot = await TestLot.commit(chain, bank)
        await lot.passDrawSlot()
        await chain.send(client.drawPreviews(lot.address), lot.creator)
        await lot.openPreviews()
        lot.config = await lot.createConfig()
        const { instructions } = await lot.openingInstructions(lot.config)
        // The pool exists on honest terms. Only the config's bytes change between tests.
        await chain.send(instructions.slice(0, -1), lot.creator)
        openAlone = instructions.slice(-1)
        honest = lot.configState
    })

    const write = (config: PoolConfig) =>
        chain.setAccount(lot.config, DBC, new Uint8Array(getPoolConfigEncoder().encode(config)))

    test.each(changes)('%s', async (_, change, code) => {
        write({ ...honest, ...change(honest) })
        await refuses(chain.send(openAlone, lot.creator), code)
    })

    test('and the untouched config opens it', async () => {
        write(honest)
        await chain.send(openAlone, lot.creator)
        expect(lot.state.status).toBe(client.Status.Open)
    })
})

describe('configs that Meteora itself accepts', () => {
    test('a lot cannot open with the terms of a smaller sale', async () => {
        const chain = await Chain.start()
        const bank = await Bank.open(chain)
        const lot = await TestLot.commit(chain, bank, { reserve: 100 })
        await lot.passDrawSlot()
        await chain.send(client.drawPreviews(lot.address), lot.creator)
        await lot.openPreviews()
        const smaller = await lot.createConfig(client.houseTerms(50))
        await refuses(lot.openBidding(smaller), client.SOLD_TO_EVERYONE_ERROR__TERMS_RESERVE)
        // At 10 percent the last bidder pays seven times what the first one did.
        const steep = await lot.createConfig(client.houseTerms(100, 9, 10))
        await refuses(lot.openBidding(steep), client.SOLD_TO_EVERYONE_ERROR__TERMS_STEEP_CURVE)
        expect((await lot.openBidding()).bytes).toBeLessThan(1232)
    })
})
