/** Builds Meteora configs that `terms::check` accepts but that are not the house curve. */
import {
    getBaseTokenForSwap, getMigrationBaseToken, getMigrationQuoteAmountFromThreshold, getMigrationThresholdPrice,
    getSwapAmountWithBuffer, type ConfigParameters,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as client from '../helpers/client.js'
import { type TestLot } from '../helpers/lot.js'

/** `to` is the square root of the price at the end of the segment, over the first price. `tokens` is a weight. */
export type Segment = { to: number; tokens: number }

/** Same reserve, fees and locks as the house. Only the curve, the raise and the supply differ. */
export function craftedTerms(reserve: number, raisePercent: number, segments: Segment[], sold = 850_000_000_000_000): ConfigParameters {
    const house = client.houseTerms(reserve)
    const weight = segments.reduce((sum, { tokens }) => sum + tokens, 0)
    const steps = segments.map(({ to, tokens }, i) => {
        const from = i ? segments[i - 1]!.to : 1
        const base = (tokens / weight) * sold
        return { from, to, base, liquidity: base / (1 / from - 1 / to) }
    })
    const quoteAtOne = steps.reduce((sum, { from, to, liquidity }) => sum + liquidity * (to - from), 0)
    const first = Math.sqrt((reserve * 1e9) / quoteAtOne)
    const q64 = (x: number) => BigInt(Math.round(x * 2 ** 52)) << 12n
    const sqrtStartPrice = q64(first)
    const prices = steps.map(({ to }) => q64(first * to))
    const curve = steps.map(({ base }, i) => {
        const [low, high] = [i ? prices[i - 1]! : sqrtStartPrice, prices[i]!]
        // One part in 1e9 extra on the last step, so that the curve reaches the reserve.
        const tokens = BigInt(Math.round(base * 1000)) * (i === steps.length - 1 ? 1_000_000_001n : 1_000_000_000n)
        return { sqrtPrice: high, liquidity: (tokens * low * high) / (high - low) / 1_000_000_000_000n }
    })
    return withSupply({ ...house, sqrtStartPrice, curve, migrationFee: { feePercentage: raisePercent, creatorFeePercentage: 100 } })
}

/** The smallest supply Meteora accepts, so that all of it is sold or pooled. */
export function withSupply(terms: ConfigParameters): ConfigParameters {
    const { migrationQuoteThreshold, sqrtStartPrice, curve, migrationFee } = terms
    const last = getMigrationThresholdPrice(migrationQuoteThreshold, sqrtStartPrice, curve)
    const sold = getBaseTokenForSwap(sqrtStartPrice, last, curve)
    const pooled = getMigrationBaseToken(getMigrationQuoteAmountFromThreshold(migrationQuoteThreshold, migrationFee.feePercentage), last, terms.migrationOption)
    const supply = getSwapAmountWithBuffer(sold, sqrtStartPrice, curve) + pooled
    return { ...terms, tokenSupply: { preMigrationTokenSupply: supply, postMigrationTokenSupply: supply } }
}

export const sol = (lamports: bigint): number => Number(lamports) / 1e9

/** What `terms::check` looks at, so a test can show that the config is inside the limits. */
export function priceRise(lot: TestLot): number {
    const { sqrtStartPrice, migrationSqrtPrice } = lot.configState
    return (Number(migrationSqrtPrice) / Number(sqrtStartPrice)) ** 2
}
