import type { PoolConfig } from '@meteora-ag/dynamic-bonding-curve-sdk'

/** The parts of a Meteora config that decide what bidders and the creator end up with. */
export type OutcomeTerms = Pick<
    PoolConfig,
    'migrationQuoteThreshold' | 'migrationFeePercentage' | 'migratedPoolFeeBps' | 'swapBaseAmount' | 'migrationBaseThreshold' | 'preMigrationTokenSupply'
> & { bidFeeBps: number }

/** Meteora keeps 0.2 percent of what goes into the pool when the curve migrates. */
const PROTOCOL_MIGRATION_BPS = 20
/** Meteora keeps a fifth of every bid fee. The lot gets the rest. */
const PROTOCOL_FEE_SHARE = 0.2

export type Outcomes = {
    /** Share of the reserve paid to the creator when the key is published, 0 to 100. */
    raisePercent: number
    /** What selling back before the hammer costs, in percent, on top of any price move. */
    bidFeePercent: number
    /** If every bidder sold at once after the hammer: how much of every 100 they get back. */
    recoverAfterHammer: number
    /** The same question if the creator never hands over the key, selling and refunds combined. */
    recoverAfterDefault: number
    /** How much of every 100 is left in the trading pool. */
    poolPercent: number
    /** Last price over first price. */
    priceRise: number
}

/**
 * Works out what the terms mean for the room. The pool after the hammer covers the whole
 * price range, so it behaves as `x * y = k` and these are exact up to rounding.
 */
export function outcomes(terms: OutcomeTerms, prices?: { sqrtStartPrice: bigint; migrationSqrtPrice: bigint }): Outcomes {
    const reserve = Number(terms.migrationQuoteThreshold)
    const sold = Number(terms.swapBaseAmount)
    const keep = 1 - PROTOCOL_MIGRATION_BPS / 10_000
    const poolQuote = reserve * (1 - terms.migrationFeePercentage / 100) * keep
    const poolBase = Number(terms.migrationBaseThreshold) * keep
    const poolFee = terms.migratedPoolFeeBps / 10_000
    const sellToPool = (tokens: number) => ((poolQuote * tokens) / (poolBase + tokens)) * (1 - poolFee)

    // In a default the vault holds the raise plus the lot's share of the smallest possible
    // bid fees, paid out evenly over the whole supply.
    const bidFee = terms.bidFeeBps / 10_000
    const minimumFees = (reserve / (1 - bidFee)) * bidFee * (1 - PROTOCOL_FEE_SHARE)
    const vault = reserve * (terms.migrationFeePercentage / 100) + minimumFees
    const perToken = vault / Number(terms.preMigrationTokenSupply)
    // Sell into the pool until its price drops to the refund rate, then burn the rest.
    const sellFirst = Math.sqrt((poolQuote * poolBase * (1 - poolFee)) / perToken) - poolBase
    const best = Math.min(sold, Math.max(0, sellFirst))

    const percent = (amount: number) => (amount / reserve) * 100
    return {
        raisePercent: terms.migrationFeePercentage,
        bidFeePercent: terms.bidFeeBps / 100,
        recoverAfterHammer: percent(sellToPool(sold)),
        recoverAfterDefault: percent(sellToPool(best) + (sold - best) * perToken),
        poolPercent: percent(poolQuote),
        priceRise: prices ? (Number(prices.migrationSqrtPrice) / Number(prices.sqrtStartPrice)) ** 2 : NaN,
    }
}

export function outcomesOf(config: PoolConfig): Outcomes {
    const bidFeeBps = Number(config.poolFees.baseFee.cliffFeeNumerator) / 100_000
    return outcomes({ ...config, bidFeeBps }, config)
}
