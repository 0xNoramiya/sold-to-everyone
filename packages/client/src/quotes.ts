/** What a bid buys and what selling back pays, worked out from the last state we read. */
import { DynamicBondingCurveClient, SwapMode, type VirtualPool } from '@meteora-ag/dynamic-bonding-curve-sdk'
import type { LotView } from './read.js'

type DbcRpc = ConstructorParameters<typeof DynamicBondingCurveClient>[0]
type Curve = NonNullable<LotView['curve']>

/** How far the price may move between the quote and the chain before the trade is refused. */
export const TOLERANCE_BPS = 1000

const swapQuote = (rpc: DbcRpc, curve: Curve, swapMode: SwapMode.PartialFill | SwapMode.ExactIn, swapBaseForQuote: boolean, amountIn: bigint) =>
    new DynamicBondingCurveClient(rpc).pool.swapQuote2({
        virtualPool: { poolState: curve.pool } as VirtualPool,
        config: curve.config,
        swapBaseForQuote,
        amountIn,
        swapMode,
        slippageBps: TOLERANCE_BPS,
        // Only fee schedules look at the time, and the house fee is flat.
        currentPoint: curve.pool.activationPoint,
    })

/** `spent` is less than `amount` when the reserve is almost met: the curve takes what it needs. */
export function quoteBid(rpc: DbcRpc, curve: Curve, amount: bigint): { tokens: bigint; spent: bigint; minimumTokens: bigint } {
    const quote = swapQuote(rpc, curve, SwapMode.PartialFill, false, amount)
    return { tokens: quote.outputAmount, spent: quote.includedFeeInputAmount, minimumTokens: quote.minimumAmountOut }
}

export function quoteSell(rpc: DbcRpc, curve: Curve, tokens: bigint): { back: bigint; minimumBack: bigint } {
    const quote = swapQuote(rpc, curve, SwapMode.ExactIn, true, tokens)
    return { back: quote.outputAmount, minimumBack: quote.minimumAmountOut }
}
