import {
    DAMM_V2_MIGRATION_FEE_ADDRESS,
    deriveDammV2PoolAddress,
    deriveDbcEventAuthority,
    deriveDbcPoolAddress,
    deriveDbcPoolAuthority,
    deriveDbcTokenVaultAddress,
    MigrationFeeOption,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import { getAddressEncoder, getProgramDerivedAddress, getU64Encoder, type Address } from '@solana/kit'
import { findHousePda, findRefundVaultPda } from './generated/pdas/index.js'
import { SOLD_TO_EVERYONE_PROGRAM_ADDRESS } from './generated/programs/index.js'

export const SLOT_HASHES_ADDRESS = 'SysvarS1otHashes111111111111111111111111111' as Address

export async function lotAddress(creator: Address, lotId: bigint): Promise<Address> {
    const [address] = await getProgramDerivedAddress({
        programAddress: SOLD_TO_EVERYONE_PROGRAM_ADDRESS,
        seeds: ['lot', getAddressEncoder().encode(creator), getU64Encoder().encode(lotId)],
    })
    return address
}

export const houseAddress = async (): Promise<Address> => (await findHousePda())[0]
export const refundVaultAddress = async (lot: Address): Promise<Address> => (await findRefundVaultPda({ lot }))[0]

export async function tokenAccount(owner: Address, mint: Address): Promise<Address> {
    const [address] = await findAssociatedTokenPda({ owner, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS })
    return address
}

/** What a client needs to know about an open lot. A decoded `Lot` account fits. */
export type OpenLot = { payout: Address; pool: Address; config: Address; baseMint: Address; quoteMint: Address }

/** The Meteora accounts shared by every payout instruction. */
export async function curveAccounts(lot: OpenLot) {
    return {
        pool: lot.pool,
        config: lot.config,
        quoteMint: lot.quoteMint,
        quoteVault: await deriveDbcTokenVaultAddress(lot.pool, lot.quoteMint),
        poolAuthority: await deriveDbcPoolAuthority(),
        eventAuthority: await deriveDbcEventAuthority(),
    }
}

/** Lots always migrate with Meteora's "customizable" DAMM v2 config. */
export const DAMM_CONFIG = DAMM_V2_MIGRATION_FEE_ADDRESS[MigrationFeeOption.Customizable]!

export const dammPoolAddress = (lot: Pick<OpenLot, 'baseMint' | 'quoteMint'>): Promise<Address> =>
    deriveDammV2PoolAddress(DAMM_CONFIG, lot.baseMint, lot.quoteMint)

export { deriveDbcPoolAddress as curvePoolAddress }
