import {
    DYNAMIC_BONDING_CURVE_ERROR__EXCEEDED_SLIPPAGE,
    DYNAMIC_BONDING_CURVE_ERROR__MIGRATION_FEE_HAS_BEEN_WITHDRAW,
    DYNAMIC_BONDING_CURVE_ERROR__POOL_IS_COMPLETED,
    getDynamicBondingCurveErrorMessage,
    type DynamicBondingCurveError,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as errors from './generated/errors/index.js'

const ours = new Map<number, string>()
for (const [name, code] of Object.entries(errors as Record<string, unknown>)) {
    if (name.startsWith('SOLD_TO_EVERYONE_ERROR__') && typeof code === 'number') ours.set(code, name)
}

/** What to tell a person. Anything not listed falls back to the program's own message. */
const PLAIN: Partial<Record<string, string>> = {
    DRAW_TOO_EARLY: 'The chain has not picked the previews yet. Give it a few seconds.',
    PREVIEWS_MISSING: 'All ten previews have to be open before bidding starts.',
    POOL_ALREADY_TRADED: 'Somebody traded in this pool before bidding opened. This lot needs a new pool.',
    KEY_ALREADY_PUBLISHED: 'The key is already public. This work is free.',
    WRONG_MASTER_KEY: 'That is not the key this lot was sealed with.',
    KEY_NOT_PUBLISHED: 'No key, no money. The key has to be public before anything is paid.',
    RESERVE_NOT_MET: 'The hammer has not fallen yet.',
    GRACE_NOT_OVER: 'The creator still has time to hand over the key.',
    LOT_DEFAULTED: 'This lot went to refunds. It pays bidders now, not the creator.',
    REFUND_TOO_SMALL: 'That is too few tokens to be worth a refund.',
}

const METEORA: Partial<Record<number, string>> = {
    [DYNAMIC_BONDING_CURVE_ERROR__EXCEEDED_SLIPPAGE]: 'The price moved while you were deciding. Nothing was spent. Try again.',
    [DYNAMIC_BONDING_CURVE_ERROR__POOL_IS_COMPLETED]: 'The hammer already fell. Bidding is over.',
    [DYNAMIC_BONDING_CURVE_ERROR__MIGRATION_FEE_HAS_BEEN_WITHDRAW]: 'The raise was already paid.',
}

const TOKEN: Partial<Record<number, string>> = { 1: 'There is not enough in this account for that.' }

/** Turns a failed transaction into one sentence that a bidder can act on. `sent` is false when it only failed in a rehearsal. */
export function explainCode(code: number | null, logs: readonly string[] = [], sent = true): string {
    const name = code === null ? undefined : ours.get(code)?.replace('SOLD_TO_EVERYONE_ERROR__', '')
    if (name) return PLAIN[name] ?? `${programMessage(logs) ?? name.toLowerCase().replaceAll('_', ' ')}.`
    if (code !== null && METEORA[code]) return METEORA[code]
    const text = logs.join('\n')
    // The system program and the token program both call this error 1.
    if (/insufficient lamports|insufficient funds for (fee|rent)/i.test(text)) return 'This wallet does not have enough SOL for the network fee and rent.'
    if (code !== null && TOKEN[code]) return TOKEN[code]
    const meteora = code !== null && code >= 6000 && code < 7000 ? getDynamicBondingCurveErrorMessage(code as DynamicBondingCurveError) : null
    if (meteora) return `Meteora refused this: ${meteora}`
    return `The network refused this${code === null ? '' : ` (error ${code})`}. Nothing was spent${sent ? ' except the network fee' : ''}.`
}

const programMessage = (logs: readonly string[]): string | undefined =>
    logs.map((line) => /Error Message: (.+?)\.?$/.exec(line)?.[1]).find(Boolean)
