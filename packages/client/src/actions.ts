/**
 * Everything a creator, a bidder or a passer-by can do to a lot, as lists of instructions.
 * Each function returns one transaction's worth. The caller picks the fee payer.
 */
import {
    derivePoolAuthority as deriveDammPoolAuthority,
    deriveEventAuthority as deriveDammEventAuthority,
    derivePositionNftAccount,
    deriveTokenVaultAddress as deriveDammVault,
} from '@meteora-ag/cp-amm-sdk'
import {
    deriveDbcEventAuthority,
    deriveDbcTokenVaultAddress,
    DYNAMIC_BONDING_CURVE_PROGRAM_ID,
    DynamicBondingCurveClient,
    getTransferPoolCreatorInstruction,
    SwapMode,
    type ConfigParameters,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getCreateAssociatedTokenIdempotentInstruction } from '@solana-program/token'
import type { Address, Instruction, TransactionSigner } from '@solana/kit'
import {
    curveAccounts,
    curvePoolAddress,
    dammPoolAddress,
    houseAddress,
    lotAddress,
    SLOT_HASHES_ADDRESS,
    tokenAccount,
    type OpenLot,
} from './addresses.js'
import {
    getClaimRefundInstructionAsync,
    getCollectBidFeesInstruction,
    getCollectPoolFeesInstruction,
    getCollectRaiseInstruction,
    getCreateLotInstruction,
    getDeclareDefaultInstructionAsync,
    getDrawPreviewsInstruction,
    getOpenBiddingInstructionAsync,
    getOpenPreviewInstruction,
    getPublishKeyInstruction,
    type CreateLotInstructionDataArgs,
} from './generated/instructions/index.js'

type DbcRpc = ConstructorParameters<typeof DynamicBondingCurveClient>[0]

/**
 * Compute limits, set from measured runs. See `docs/MEASUREMENTS.md`. Every try at finding a program
 * address costs 1,500, and an unlucky lot needs many, so each limit has room for more than twenty. A lot
 * that does not fit could never be opened, because its address does not change on a second attempt.
 */
export const COMPUTE = {
    createLot: 60_000,
    draw: 40_000,
    openPreviews: 50_000,
    createConfig: 70_000,
    openBidding: 220_000,
    bid: 110_000,
    publishAndCollect: 400_000,
    collect: 150_000,
    migrate: 230_000,
    declareDefault: 180_000,
    refund: 80_000,
} as const

export async function createLot(input: {
    creator: TransactionSigner
    payer: TransactionSigner
    args: CreateLotInstructionDataArgs
}): Promise<{ lot: Address; instructions: Instruction[] }> {
    const lot = await lotAddress(input.creator.address, BigInt(input.args.lotId))
    return { lot, instructions: [getCreateLotInstruction({ ...input.args, creator: input.creator, payer: input.payer, lot })] }
}

export const drawPreviews = (lot: Address): Instruction[] => [
    getDrawPreviewsInstruction({ lot, slotHashes: SLOT_HASHES_ADDRESS }),
]

export type PreviewProof = { index: number; key: Uint8Array; proof: Uint8Array[] }

/** A proof grows with the number of pieces. Above 256 pieces, three of them no longer fit in a transaction. */
const previewsPerTransaction = (proofLength: number): number => (proofLength > 8 ? 2 : 3)

export function openPreviews(lot: Address, previews: readonly PreviewProof[]): Instruction[][] {
    const size = previewsPerTransaction(Math.max(0, ...previews.map(({ proof }) => proof.length)))
    const instructions = previews.map(({ index, key, proof }) =>
        getOpenPreviewInstruction({ lot, index, pieceKey: key, proof }),
    )
    return Array.from({ length: Math.ceil(instructions.length / size) }, (_, i) =>
        instructions.slice(i * size, (i + 1) * size),
    )
}

/** Creates a Meteora config on house terms. Lots with the same reserve can share one. */
export async function createConfig(
    rpc: DbcRpc,
    input: { config: TransactionSigner; payer: TransactionSigner; quoteMint: Address; terms: ConfigParameters },
): Promise<Instruction[]> {
    const house = await houseAddress()
    const { instructions } = await new DynamicBondingCurveClient(rpc).partner.createConfig({
        config: input.config,
        feeClaimer: house,
        leftoverReceiver: house,
        payer: input.payer,
        quoteMint: input.quoteMint,
        ...input.terms,
    })
    return instructions
}

/**
 * Creates the pool, hands its creator role to the lot, and opens bidding. These three must
 * share a transaction, or somebody could trade before the lot is watching.
 */
export async function openBidding(
    rpc: DbcRpc,
    input: {
        creator: TransactionSigner
        payer: TransactionSigner
        lot: Address
        baseMint: TransactionSigner
        config: Address
        quoteMint: Address
        name: string
        symbol: string
        uri: string
    },
): Promise<{ pool: Address; instructions: Instruction[] }> {
    const { creator, lot, config, quoteMint } = input
    const pool = await curvePoolAddress(quoteMint, input.baseMint.address, config)
    const { instructions: createPool } = await new DynamicBondingCurveClient(rpc).creator.createPool({
        baseMint: input.baseMint,
        config,
        name: input.name,
        symbol: input.symbol,
        uri: input.uri,
        payer: input.payer,
        poolCreator: creator,
    })
    return {
        pool,
        instructions: [
            ...createPool,
            getTransferPoolCreatorInstruction({
                virtualPool: pool,
                config,
                creator,
                newCreator: lot,
                eventAuthority: await deriveDbcEventAuthority(),
                program: DYNAMIC_BONDING_CURVE_PROGRAM_ID,
            }),
            await getOpenBiddingInstructionAsync({ creator, lot, pool, config, quoteMint }),
        ],
    }
}

/** Bids up to `amount`. Only what is needed to meet the reserve is spent. */
export async function bid(
    rpc: DbcRpc,
    input: { pool: Address; bidder: TransactionSigner; payer?: TransactionSigner; amount: bigint; minimumTokens: bigint },
): Promise<Instruction[]> {
    const { instructions } = await new DynamicBondingCurveClient(rpc).pool.swap2({
        swapMode: SwapMode.PartialFill,
        swapBaseForQuote: false,
        amountIn: input.amount,
        minimumAmountOut: input.minimumTokens,
        owner: input.bidder,
        pool: input.pool,
        referralTokenAccount: null,
        ...(input.payer && { payer: input.payer }),
    })
    return instructions
}

/** Sells lot tokens back to the curve. Only possible until the hammer falls. */
export async function sellBack(
    rpc: DbcRpc,
    input: { pool: Address; bidder: TransactionSigner; payer?: TransactionSigner; tokens: bigint; minimumQuote: bigint },
): Promise<Instruction[]> {
    const { instructions } = await new DynamicBondingCurveClient(rpc).pool.swap2({
        swapMode: SwapMode.ExactIn,
        swapBaseForQuote: true,
        amountIn: input.tokens,
        minimumAmountOut: input.minimumQuote,
        owner: input.bidder,
        pool: input.pool,
        referralTokenAccount: null,
        ...(input.payer && { payer: input.payer }),
    })
    return instructions
}

const ensureTokenAccount = async (payer: TransactionSigner, owner: Address, mint: Address): Promise<Instruction> =>
    getCreateAssociatedTokenIdempotentInstruction({ payer, owner, mint, ata: await tokenAccount(owner, mint) })

export const publishKey = (lot: Address, masterKey: Uint8Array): Instruction[] => [
    getPublishKeyInstruction({ lot, masterKey }),
]

export async function collectRaise(lot: Address, state: OpenLot, payer: TransactionSigner): Promise<Instruction[]> {
    return [
        await ensureTokenAccount(payer, state.payout, state.quoteMint),
        getCollectRaiseInstruction({
            lot,
            payout: state.payout,
            payoutToken: await tokenAccount(state.payout, state.quoteMint),
            ...(await curveAccounts(state)),
        }),
    ]
}

/** Key out, creator paid, in one transaction. */
export async function publishAndCollect(
    lot: Address,
    state: OpenLot,
    payer: TransactionSigner,
    masterKey: Uint8Array,
): Promise<Instruction[]> {
    return [...publishKey(lot, masterKey), ...(await collectRaise(lot, state, payer))]
}

async function baseSide(state: OpenLot, payer: Address) {
    return {
        baseMint: state.baseMint,
        baseVault: await deriveDbcTokenVaultAddress(state.pool, state.baseMint),
        anyBaseAccount: await tokenAccount(payer, state.baseMint),
    }
}

export async function collectBidFees(lot: Address, state: OpenLot, payer: TransactionSigner): Promise<Instruction[]> {
    return [
        await ensureTokenAccount(payer, state.payout, state.quoteMint),
        await ensureTokenAccount(payer, payer.address, state.baseMint),
        getCollectBidFeesInstruction({
            lot,
            payout: state.payout,
            payoutToken: await tokenAccount(state.payout, state.quoteMint),
            ...(await curveAccounts(state)),
            ...(await baseSide(state, payer.address)),
        }),
    ]
}

/** Moves the pool to DAMM v2. Meteora's own keeper does this on mainnet, but not on devnet. */
export async function migrate(rpc: DbcRpc, pool: Address, payer: TransactionSigner) {
    return new DynamicBondingCurveClient(rpc).migration.migrateToDammV2({ pool, payer })
}

export async function collectPoolFees(
    lot: Address,
    state: OpenLot,
    payer: TransactionSigner,
    position: { address: Address; nftMint: Address },
): Promise<Instruction[]> {
    const dammPool = await dammPoolAddress(state)
    return [
        await ensureTokenAccount(payer, state.payout, state.quoteMint),
        await ensureTokenAccount(payer, state.payout, state.baseMint),
        getCollectPoolFeesInstruction({
            lot,
            payout: state.payout,
            payoutBaseToken: await tokenAccount(state.payout, state.baseMint),
            payoutToken: await tokenAccount(state.payout, state.quoteMint),
            baseMint: state.baseMint,
            quoteMint: state.quoteMint,
            dammPool,
            position: position.address,
            positionNftAccount: await derivePositionNftAccount(position.nftMint),
            tokenAVault: await deriveDammVault(state.baseMint, dammPool),
            tokenBVault: await deriveDammVault(state.quoteMint, dammPool),
            dammPoolAuthority: await deriveDammPoolAuthority(),
            dammEventAuthority: await deriveDammEventAuthority(),
        }),
    ]
}

export async function declareDefault(lot: Address, state: OpenLot, payer: TransactionSigner): Promise<Instruction[]> {
    const curve = await curveAccounts(state)
    const base = await baseSide(state, payer.address)
    return [
        await ensureTokenAccount(payer, payer.address, state.baseMint),
        await getDeclareDefaultInstructionAsync({
            payer,
            lot,
            refundMint: state.quoteMint,
            curvePool: curve.pool,
            curveConfig: curve.config,
            curveQuoteMint: curve.quoteMint,
            curveQuoteVault: curve.quoteVault,
            curvePoolAuthority: curve.poolAuthority,
            curveEventAuthority: curve.eventAuthority,
            baseBaseMint: base.baseMint,
            baseBaseVault: base.baseVault,
            baseAnyBaseAccount: base.anyBaseAccount,
        }),
    ]
}

export async function claimRefund(
    lot: Address,
    state: OpenLot,
    holder: TransactionSigner,
    amount: bigint,
    payer: TransactionSigner = holder,
): Promise<Instruction[]> {
    return [
        await ensureTokenAccount(payer, holder.address, state.quoteMint),
        await getClaimRefundInstructionAsync({
            holder,
            lot,
            baseMint: state.baseMint,
            holderBase: await tokenAccount(holder.address, state.baseMint),
            holderQuote: await tokenAccount(holder.address, state.quoteMint),
            amount,
        }),
    ]
}
