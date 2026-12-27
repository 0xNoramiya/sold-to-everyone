import { expect } from 'vitest'
import { ProgramError } from './chain.js'

export { DYNAMIC_BONDING_CURVE_ERROR__MIGRATION_FEE_HAS_BEEN_WITHDRAW as DBC_ALREADY_WITHDRAWN, DYNAMIC_BONDING_CURVE_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION as DBC_NOT_PERMITTED, DYNAMIC_BONDING_CURVE_ERROR__UNAUTHORIZED as DBC_UNAUTHORIZED } from '@meteora-ag/dynamic-bonding-curve-sdk'

/** Passes only if the program returned exactly this code. */
export async function refuses(action: Promise<unknown>, code: number): Promise<void> {
    const outcome = await action.then(
        () => 'it went through',
        (error: unknown) => {
            if (error instanceof ProgramError) return error
            throw error
        },
    )
    if (typeof outcome === 'string') throw new Error(`Expected error ${code}, but ${outcome}`)
    expect(outcome.code, outcome.logs).toBe(code)
}
