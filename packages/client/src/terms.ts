import {
    ActivationType,
    BaseFeeMode,
    buildCurve,
    CollectFeeMode,
    DammV2BaseFeeMode,
    DammV2DynamicFeeMode,
    MigratedCollectFeeMode,
    MigrationFeeOption,
    MigrationOption,
    TokenAuthorityOption,
    TokenDecimal,
    TokenType,
    type ConfigParameters,
} from '@meteora-ag/dynamic-bonding-curve-sdk'

export const RAISE_PERCENT = 70
export const BASE_DECIMALS = 6
export const TOTAL_SUPPLY = 1_000_000_000
export const DEFAULT_GRACE_SECONDS = 72 * 60 * 60

/**
 * The curve every lot uses. `reserve` is in whole quote tokens, for example 100 for 100 SOL.
 *
 * `pooledSupplyPercent` sets how steep the curve is. At 18 the price rises 1.87x from first bid
 * to last. The program refuses anything that doubles it, so only tests pass another number.
 */
export function houseTerms(reserve: number, quoteDecimals = 9, pooledSupplyPercent = 18): ConfigParameters {
    return buildCurve({
        token: {
            tokenType: TokenType.SPLToken,
            tokenBaseDecimal: TokenDecimal.SIX,
            tokenQuoteDecimal: quoteDecimals,
            tokenAuthorityOption: TokenAuthorityOption.Immutable,
            totalTokenSupply: TOTAL_SUPPLY,
            leftover: 0,
        },
        fee: {
            baseFeeParams: {
                baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
                feeSchedulerParam: { startingFeeBps: 100, endingFeeBps: 100, numberOfPeriod: 0, totalDuration: 0 },
            },
            dynamicFeeEnabled: false,
            collectFeeMode: CollectFeeMode.QuoteToken,
            creatorTradingFeePercentage: 100,
            poolCreationFee: 0,
            enableFirstSwapWithMinFee: false,
        },
        migration: {
            migrationOption: MigrationOption.MET_DAMM_V2,
            migrationFeeOption: MigrationFeeOption.Customizable,
            migrationFee: { feePercentage: RAISE_PERCENT, creatorFeePercentage: 100 },
            migratedPoolFee: {
                collectFeeMode: MigratedCollectFeeMode.QuoteToken,
                dynamicFee: DammV2DynamicFeeMode.Disabled,
                poolFeeBps: 100,
                baseFeeMode: DammV2BaseFeeMode.FeeTimeSchedulerLinear,
            },
        },
        liquidityDistribution: {
            partnerLiquidityPercentage: 0,
            partnerPermanentLockedLiquidityPercentage: 0,
            creatorLiquidityPercentage: 0,
            creatorPermanentLockedLiquidityPercentage: 100,
        },
        lockedVesting: {
            totalLockedVestingAmount: 0,
            numberOfVestingPeriod: 0,
            cliffUnlockAmount: 0,
            totalVestingDuration: 0,
            cliffDurationFromMigrationTime: 0,
        },
        activationType: ActivationType.Timestamp,
        percentageSupplyOnMigration: pooledSupplyPercent,
        migrationQuoteThreshold: reserve,
    })
}
