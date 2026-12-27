/**
 * The life of a lot as a list of steps. The command line tool, the site and the scheduled
 * job all use this, so there is one place that knows what comes next.
 */
import type { ConfigParameters } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { generateKeyPairSigner, type Address, type Instruction, type Rpc, type Signature, type SolanaRpcApi, type TransactionSigner } from '@solana/kit'
import * as actions from './actions.js'
import { lotAddress } from './addresses.js'
import { SOLD_TO_EVERYONE_ERROR__DRAW_TOO_EARLY } from './generated/errors/index.js'
import type { CreateLotInstructionDataArgs } from './generated/instructions/index.js'
import { Status } from './generated/types/index.js'
import { findPosition, readLot, type LotView } from './read.js'
import { Refused, send } from './send.js'

type Chain = Rpc<SolanaRpcApi>

export type StepName =
    | 'commit' | 'draw' | 'open previews' | 'create config' | 'open bidding'
    | 'publish and collect' | 'collect raise' | 'collect bid fees' | 'collect pool fees' | 'migrate' | 'declare default'

export type Step = { name: StepName; instructions: Instruction[]; units: number }
/** Signs and sends one step. The site and the tools each have their own way to do that. */
export type Run = (step: Step) => Promise<Signature>

export const runWith = (
    rpc: Chain,
    payer: TransactionSigner,
    onDone?: (step: Step, signature: Signature) => void,
    commitment?: 'confirmed' | 'finalized',
): Run =>
    async (step) => {
        const signature = await send(rpc, step.instructions, payer, step.units, commitment)
        onDone?.(step, signature)
        return signature
    }

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The draw can only be made for about 100 seconds, so this waits closely and acts at once. */
export async function drawWhenReady(rpc: Chain, run: Run, view: LotView): Promise<void> {
    for (let attempt = 0; ; attempt++) {
        const slot = await rpc.getSlot({ commitment: 'confirmed' }).send()
        if (slot > view.lot.targetSlot) {
            try {
                await run({ name: 'draw', instructions: actions.drawPreviews(view.address), units: actions.COMPUTE.draw })
                return
            } catch (error) {
                const again = await readLot(rpc, view.address)
                if (again && again.lot.status !== Status.Committed) return // Somebody else was faster.
                const early = error instanceof Refused && error.code === SOLD_TO_EVERYONE_ERROR__DRAW_TOO_EARLY
                if (!early || attempt > 60) throw error
            }
        }
        await pause(500)
    }
}

export type OpenLotInput = {
    rpc: Chain
    run: Run
    creator: TransactionSigner
    payer: TransactionSigner
    /** Pays for the config, which needs no creator. With a wallet this saves the creator a question. */
    helper?: TransactionSigner
    args: CreateLotInstructionDataArgs & { quoteMint: Address }
    /** Gives the key and proof for a drawn piece. The master key stays with the caller. */
    previewFor: (index: number) => actions.PreviewProof
    terms: ConfigParameters
    /** A config that is already on the chain with exactly these terms. */
    config?: Address
    name: string
    symbol: string
    uri: string
    /** Called before each step, for progress. */
    onStep?: (name: StepName) => void
}

/** Takes a lot from nothing to open for bids. Safe to call again after a crash: it reads the chain and carries on. */
export async function openLot(input: OpenLotInput): Promise<LotView> {
    const { rpc, creator, payer, args } = input
    const run: Run = (step) => {
        input.onStep?.(step.name)
        return input.run(step)
    }
    const address = await lotAddress(creator.address, BigInt(args.lotId))
    const look = async (): Promise<LotView> => {
        const view = await readLot(rpc, address)
        if (!view) throw new Error('The lot is not on the chain yet. Try again.')
        return view
    }

    let view = await readLot(rpc, address)
    if (!view) {
        const { instructions } = await actions.createLot({ creator, payer, args })
        await run({ name: 'commit', instructions, units: actions.COMPUTE.createLot })
        view = await look()
    }
    if (view.lot.status === Status.Committed) {
        await drawWhenReady(rpc, run, view)
        view = await look()
    }
    if (view.lot.status === Status.Void) {
        throw new Error('The draw came too late, so this lot is void. Seal the work again with a new lot number.')
    }
    if (view.lot.status === Status.Drawn) {
        const { lot } = view
        const missing = lot.drawn.filter((_, place) => !(lot.opened & (1 << place)))
        for (const instructions of actions.openPreviews(address, missing.map(input.previewFor))) {
            await run({ name: 'open previews', instructions, units: actions.COMPUTE.openPreviews })
        }
        let config = input.config
        if (!config) {
            const signer = await generateKeyPairSigner()
            const instructions = await actions.createConfig(rpc, { config: signer, payer: input.helper ?? payer, quoteMint: args.quoteMint, terms: input.terms })
            await run({ name: 'create config', instructions, units: actions.COMPUTE.createConfig })
            config = signer.address
        }
        const { instructions } = await actions.openBidding(rpc, {
            creator, payer, lot: address, config,
            baseMint: await generateKeyPairSigner(),
            quoteMint: args.quoteMint,
            name: input.name, symbol: input.symbol, uri: input.uri,
        })
        await run({ name: 'open bidding', instructions, units: actions.COMPUTE.openBidding })
        view = await look()
    }
    return view
}

/** Meteora's bit for "the creator took their share of the raise". */
const CREATOR_TOOK_RAISE = 0b010

/** What anyone could do for this lot right now. Every step is open to all, and none of them pays the caller. */
export async function dueSteps(
    rpc: Chain,
    view: LotView,
    payer: TransactionSigner,
    options: { now?: bigint; slot?: bigint; poolFees?: boolean; declareDefault?: boolean } = {},
): Promise<Step[]> {
    const { address, lot, curve, stage } = view
    const { COMPUTE } = actions
    const now = options.now ?? BigInt(Math.floor(Date.now() / 1000))
    const steps: Step[] = []

    if (stage === 'committed') {
        const slot = options.slot ?? (await rpc.getSlot({ commitment: 'confirmed' }).send())
        if (slot > lot.targetSlot) steps.push({ name: 'draw', instructions: actions.drawPreviews(address), units: COMPUTE.draw })
    }
    if (!curve) return steps
    const complete = curve.pool.quoteReserve >= lot.reserve
    if (stage === 'free' && complete && !(curve.pool.migrationFeeWithdrawStatus & CREATOR_TOOK_RAISE)) {
        steps.push({ name: 'collect raise', instructions: await actions.collectRaise(address, lot, payer), units: COMPUTE.collect })
    }
    if (stage === 'free' && curve.pool.creatorQuoteFee > 0n) {
        steps.push({ name: 'collect bid fees', instructions: await actions.collectBidFees(address, lot, payer), units: COMPUTE.collect })
    }
    if (complete && !curve.pool.isMigrated) {
        steps.push({ name: 'migrate', instructions: (await actions.migrate(rpc, lot.pool, payer)).instructions, units: COMPUTE.migrate })
    }
    if (options.declareDefault !== false && stage === 'sold' && view.deadline !== null && now > view.deadline) {
        steps.push({ name: 'declare default', instructions: await actions.declareDefault(address, lot, payer), units: COMPUTE.declareDefault })
    }
    if (options.poolFees && stage === 'free' && curve.pool.isMigrated) {
        const position = await findPosition(rpc, address, lot)
        if (position) steps.push({ name: 'collect pool fees', instructions: await actions.collectPoolFees(address, lot, payer, position), units: COMPUTE.collect })
    }
    return steps
}

export type PublishAdvice = { ok: boolean; reason: string }

/**
 * Whether publishing now gets the creator paid. Give it a view read at `finalized`: if the last
 * bid could still be undone, the key would be out and the lot unsold.
 */
export function shouldPublish(view: LotView, now: bigint): PublishAdvice {
    switch (view.stage) {
        case 'free':
            return { ok: false, reason: 'The key is already public.' }
        case 'defaulted':
            return { ok: false, reason: 'This lot went to refunds. Publishing now frees the work, but pays you nothing.' }
        case 'sold':
            break
        default:
            return { ok: false, reason: 'The hammer has not fallen. Publishing now gives the work away, and you are only paid if people meet the reserve anyway.' }
    }
    // Close to the deadline somebody can see the key in flight and declare the default first.
    if (view.deadline !== null && now > view.deadline - 60n) {
        return { ok: false, reason: 'Your time is up. If somebody declares a default first, the key is public and you are paid nothing.' }
    }
    return { ok: true, reason: 'The reserve is met. Publishing the key pays you in the same transaction.' }
}
