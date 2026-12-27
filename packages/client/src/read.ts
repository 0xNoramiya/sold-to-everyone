/** Everything the site and the tools need to know about a lot, read from the chain. */
import { derivePositionNftAccount, getPositionDecoder, POSITION_DISCRIMINATOR } from '@meteora-ag/cp-amm-sdk'
import {
    getPoolConfigDecoder,
    getVirtualPoolDecoder,
    type PoolConfig,
    type VirtualPool,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import {
    getAddressDecoder,
    getAddressEncoder,
    getBase58Decoder,
    getProgramDerivedAddress,
    type Address,
    type Base58EncodedBytes,
    type Rpc,
    type SolanaRpcApi,
} from '@solana/kit'
import { dammPoolAddress, type OpenLot } from './addresses.js'
import { getLotDecoder, LOT_DISCRIMINATOR, type Lot } from './generated/accounts/index.js'
import { SOLD_TO_EVERYONE_PROGRAM_ADDRESS } from './generated/programs/index.js'
import { Status } from './generated/types/index.js'

const METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s' as Address
const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111' as Address
const DAMM_V2 = 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG' as Address
const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN' as Address

type Chain = Rpc<SolanaRpcApi>
type Commitment = 'confirmed' | 'finalized'

/** Reads accounts in one request, so that they all come from the same moment. */
async function readAccounts(rpc: Chain, addresses: Address[], commitment: Commitment) {
    const { value } = await rpc.getMultipleAccounts(addresses, { encoding: 'base64', commitment }).send()
    return value.map((account) => account && { owner: account.owner, data: Uint8Array.from(atob(account.data[0]), (c) => c.charCodeAt(0)) })
}

const base58 = (bytes: Uint8Array) => getBase58Decoder().decode(bytes) as unknown as Base58EncodedBytes

/** Where a lot is in its life. `sold` means the hammer fell and the key is still missing. */
export type Stage = 'committed' | 'drawn' | 'void' | 'bidding' | 'sold' | 'free' | 'defaulted'

export type LotView = {
    address: Address
    lot: Lot
    stage: Stage
    /** The curve and its config, once bidding has opened. */
    curve: { pool: VirtualPool['poolState']; config: PoolConfig } | null
    /** When the creator runs out of time, in seconds since 1970. Null until the hammer falls. */
    deadline: bigint | null
}

export function stageOf(lot: Lot, curve: LotView['curve']): Stage {
    if (lot.status === Status.Defaulted) return 'defaulted'
    if (lot.keyPublished) return 'free'
    if (lot.status === Status.Void) return 'void'
    if (lot.status === Status.Committed) return 'committed'
    if (lot.status === Status.Drawn || !curve) return 'drawn'
    return curve.pool.quoteReserve >= lot.reserve ? 'sold' : 'bidding'
}

export async function readLot(rpc: Chain, address: Address, commitment: Commitment = 'confirmed'): Promise<LotView | null> {
    const [account] = await readAccounts(rpc, [address], commitment)
    if (!account || account.owner !== SOLD_TO_EVERYONE_PROGRAM_ADDRESS) return null
    if (!LOT_DISCRIMINATOR.every((byte, i) => account.data[i] === byte)) return null
    let lot = getLotDecoder().decode(account.data)
    let curve: LotView['curve'] = null
    if (lot.status === Status.Open || lot.status === Status.Defaulted) {
        const [again, pool, config] = await readAccounts(rpc, [address, lot.pool, lot.config], commitment)
        if (again?.owner !== SOLD_TO_EVERYONE_PROGRAM_ADDRESS || pool?.owner !== DBC || config?.owner !== DBC) throw new Error('The RPC gave an incomplete answer. Try again.')
        lot = getLotDecoder().decode(again.data)
        curve = { pool: getVirtualPoolDecoder().decode(pool.data).poolState, config: getPoolConfigDecoder().decode(config.data) }
    }
    const fell = curve?.pool.finishCurveTimestamp ?? 0n
    return { address, lot, curve, stage: stageOf(lot, curve), deadline: fell > 0n ? fell + BigInt(lot.graceSeconds) : null }
}

/** Every lot a wallet ever committed, void and abandoned ones included. */
export async function lotsOf(rpc: Chain, creator: Address): Promise<{ address: Address; lot: Lot }[]> {
    const accounts = await rpc
        .getProgramAccounts(SOLD_TO_EVERYONE_PROGRAM_ADDRESS, {
            encoding: 'base64',
            commitment: 'confirmed',
            filters: [
                { memcmp: { offset: 0n, bytes: base58(new Uint8Array(LOT_DISCRIMINATOR)), encoding: 'base58' } },
                { memcmp: { offset: 8n, bytes: creator as unknown as Base58EncodedBytes, encoding: 'base58' } },
            ],
        })
        .send()
    return accounts
        .map(({ pubkey, account }) => ({ address: pubkey, lot: getLotDecoder().decode(Uint8Array.from(atob(account.data[0]), (c) => c.charCodeAt(0))) }))
        .sort((a, b) => Number(a.lot.commitSlot - b.lot.commitSlot))
}

/** How often a creator started over. Everyone can see it, because a re-roll is how you would cheat the draw. */
export function trackRecord(lots: readonly { lot: Lot }[], currentSlot: bigint) {
    const day = (24n * 60n * 60n * 1000n) / 200n
    const of = (test: (lot: Lot) => boolean) => lots.filter(({ lot }) => test(lot)).length
    return {
        committed: lots.length,
        opened: of((lot) => lot.status === Status.Open || lot.status === Status.Defaulted),
        voided: of((lot) => lot.status === Status.Void),
        defaulted: of((lot) => lot.status === Status.Defaulted),
        /** Committed or drawn, then left alone for a day. */
        abandoned: of((lot) => (lot.status === Status.Committed || lot.status === Status.Drawn) && !lot.keyPublished && lot.commitSlot + day < currentSlot),
    }
}

/** Name, symbol and address of the manifest, from the coin's own metadata. Nobody can change them. */
export async function readMetadata(rpc: Chain, mint: Address): Promise<{ name: string; symbol: string; uri: string } | null> {
    const encode = getAddressEncoder().encode
    const [address] = await getProgramDerivedAddress({ programAddress: METADATA_PROGRAM, seeds: ['metadata', encode(METADATA_PROGRAM), encode(mint)] })
    const [account] = await readAccounts(rpc, [address], 'confirmed')
    if (account?.owner !== METADATA_PROGRAM) return null
    let at = 1 + 32 + 32
    const text = () => {
        const length = new DataView(account.data.buffer).getUint32(at, true)
        const bytes = account.data.subarray(at + 4, at + 4 + length)
        at += 4 + length
        return new TextDecoder().decode(bytes).replaceAll('\0', '')
    }
    return { name: text(), symbol: text(), uri: text() }
}

/** The lot's own liquidity position in the pool after the sale. Null until somebody migrates it. */
export async function findPosition(rpc: Chain, lotAddress: Address, lot: Pick<OpenLot, 'baseMint' | 'quoteMint'>) {
    const accounts = await rpc
        .getProgramAccounts(DAMM_V2, {
            encoding: 'base64',
            commitment: 'confirmed',
            filters: [
                { memcmp: { offset: 0n, bytes: base58(new Uint8Array(POSITION_DISCRIMINATOR)), encoding: 'base58' } },
                { memcmp: { offset: 8n, bytes: (await dammPoolAddress(lot)) as unknown as Base58EncodedBytes, encoding: 'base58' } },
            ],
        })
        .send()
    const positions = accounts.map(({ pubkey, account }) => ({
        address: pubkey,
        ...getPositionDecoder().decode(Uint8Array.from(atob(account.data[0]), (c) => c.charCodeAt(0))),
    }))
    // Anyone can add a position of their own. The lot's has liquidity locked for good, so look at the largest first.
    const largest = positions.sort((a, b) => (a.permanentLockedLiquidity < b.permanentLockedLiquidity ? 1 : -1)).slice(0, 100)
    if (!largest.length) return null
    // Whoever owns the position's token owns the position. Meteora keeps that token at a known address.
    const holders = await readAccounts(rpc, await Promise.all(largest.map(({ nftMint }) => derivePositionNftAccount(nftMint))), 'confirmed')
    return largest.find((_, i) => holders[i] && getAddressDecoder().decode(holders[i].data.subarray(32, 64)) === lotAddress) ?? null
}

export type ProgramStatus = { deployedSlot: bigint; upgradeAuthority: Address | null }

/** Who can still change the program. `null` means nobody, forever. */
export async function programStatus(rpc: Chain, program: Address = SOLD_TO_EVERYONE_PROGRAM_ADDRESS): Promise<ProgramStatus | null> {
    const [dataAddress] = await getProgramDerivedAddress({ programAddress: LOADER, seeds: [getAddressEncoder().encode(program)] })
    const { value } = await rpc.getAccountInfo(dataAddress, { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 45 } }).send()
    if (!value || value.owner !== LOADER) return null
    const data = Uint8Array.from(atob(value.data[0]), (c) => c.charCodeAt(0))
    return {
        deployedSlot: new DataView(data.buffer).getBigUint64(4, true),
        upgradeAuthority: data[12] === 1 ? getAddressDecoder().decode(data.subarray(13, 45)) : null,
    }
}
