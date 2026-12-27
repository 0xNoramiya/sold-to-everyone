import { getSetComputeUnitLimitInstruction } from '@solana-program/compute-budget'
import {
    appendTransactionMessageInstructions,
    createTransactionMessage,
    getBase64EncodedWireTransaction,
    getSignatureFromTransaction,
    partiallySignTransactionMessageWithSigners,
    pipe,
    setTransactionMessageFeePayer,
    setTransactionMessageFeePayerSigner,
    setTransactionMessageLifetimeUsingBlockhash,
    type Address,
    type Instruction,
    type Rpc,
    type Signature,
    type SolanaRpcApi,
    type Transaction,
    type TransactionSigner,
} from '@solana/kit'
import { explainCode } from './explain.js'

/** A transaction that the chain, or a simulation of it, refused. `message` is fit to show a person. */
export class Refused extends Error {
    constructor(
        readonly code: number | null,
        readonly logs: readonly string[],
        /** Set when the transaction reached the chain and failed there. */
        readonly signature?: Signature,
    ) {
        super(explainCode(code, logs))
    }
}

/** Finds the program's own error number inside whatever shape the RPC used. */
export function errorCode(error: unknown): number | null {
    if (!error || typeof error !== 'object') return null
    if ('Custom' in error) return Number(error.Custom)
    for (const value of Object.values(error)) {
        const code = errorCode(value)
        if (code !== null) return code
    }
    return null
}

type Built = Transaction & { lastValidBlockHeight: bigint }

/** A version 0 transaction with a compute limit, signed by every signer that is present. */
export async function build(
    rpc: Rpc<SolanaRpcApi>,
    instructions: readonly Instruction[],
    payer: Address | TransactionSigner,
    units: number,
): Promise<Built> {
    const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
    const message = pipe(
        createTransactionMessage({ version: 0 }),
        (m) => (typeof payer === 'string' ? setTransactionMessageFeePayer(payer, m) : setTransactionMessageFeePayerSigner(payer, m)),
        (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
        (m) => appendTransactionMessageInstructions([getSetComputeUnitLimitInstruction({ units }), ...instructions], m),
    )
    const transaction = await partiallySignTransactionMessageWithSigners(message)
    return { ...transaction, lastValidBlockHeight: lifetime.lastValidBlockHeight }
}

/** Runs a transaction without sending it. Throws `Refused` if it would fail. */
export async function rehearse(rpc: Rpc<SolanaRpcApi>, transaction: Transaction, options: { checkSignatures?: boolean } = {}): Promise<void> {
    const wire = getBase64EncodedWireTransaction(transaction)
    const { value } = await rpc
        .simulateTransaction(wire, { encoding: 'base64', commitment: 'confirmed', sigVerify: options.checkSignatures ?? true, replaceRecentBlockhash: false })
        .send()
    if (value.err) throw new Refused(errorCode(value.err), value.logs ?? [])
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Sends the same signed transaction until it lands or its blockhash is too old to matter. */
export async function deliver(rpc: Rpc<SolanaRpcApi>, transaction: Built, commitment: 'confirmed' | 'finalized' = 'finalized'): Promise<Signature> {
    const wire = getBase64EncodedWireTransaction(transaction)
    const signature = getSignatureFromTransaction(transaction)
    for (let round = 0; ; round++) {
        if (round % 5 === 0) await rpc.sendTransaction(wire, { encoding: 'base64', skipPreflight: true, maxRetries: 0n }).send()
        await pause(400)
        const { value } = await rpc.getSignatureStatuses([signature]).send()
        const status = value[0]
        if (status?.err) throw new Refused(errorCode(status.err), [], signature)
        if (status?.confirmationStatus === 'finalized' || (commitment === 'confirmed' && status?.confirmationStatus === 'confirmed')) return signature
        if (!status && round % 5 === 4) {
            const height = await rpc.getBlockHeight({ commitment: 'confirmed' }).send()
            if (height > transaction.lastValidBlockHeight) {
                throw new Error('The network did not pick this up in time. Nothing was spent. Try again.')
            }
        }
    }
}

/** Build, rehearse, deliver. */
export async function send(
    rpc: Rpc<SolanaRpcApi>,
    instructions: readonly Instruction[],
    payer: TransactionSigner,
    units: number,
    commitment?: 'confirmed' | 'finalized',
): Promise<Signature> {
    const transaction = await build(rpc, instructions, payer, units)
    await rehearse(rpc, transaction)
    return deliver(rpc, transaction, commitment)
}
