import { FailedTransactionMetadata, LiteSVM, type TransactionMetadata } from 'litesvm'
import {
    appendTransactionMessageInstructions,
    createSolanaRpcFromTransport,
    createTransactionMessage,
    generateKeyPairSigner,
    getBase58Encoder,
    getBase64Decoder,
    getBase64Encoder,
    getBase64EncodedWireTransaction,
    lamports,
    pipe,
    setTransactionMessageFeePayerSigner,
    setTransactionMessageLifetimeUsingBlockhash,
    signTransactionMessageWithSigners,
    type Address,
    type Instruction,
    type KeyPairSigner,
} from '@solana/kit'
import { readFileSync } from 'node:fs'
import { deriveDbcPoolAuthority } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getSetComputeUnitLimitInstruction } from '@solana-program/compute-budget'
import { SOLD_TO_EVERYONE_PROGRAM_ADDRESS } from '@sold-to-everyone/client'

const SOL = 1_000_000_000n
const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN' as Address
const DAMM_V2 = 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG' as Address
const METAPLEX = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s' as Address

/** `S2E_BINARIES=devnet` runs the suite on programs dumped from devnet. */
export const BINARIES = process.env.S2E_BINARIES === 'devnet' ? 'devnet' : 'sdk'
const file = (path: string) => new URL(`../${path}`, import.meta.url).pathname

/** A program error, with the code the program returned. Any other failure has no code. */
export class ProgramError extends Error {
    constructor(
        readonly code: number | null,
        readonly instruction: number | null,
        readonly logs: string,
    ) {
        super(`Transaction failed with code ${code}\n${logs}`)
    }
}

export type Sent = { meta: TransactionMetadata; bytes: number; units: number; events: string[] }

export class Chain {
    readonly svm = new LiteSVM()
    readonly rpc = createSolanaRpcFromTransport(async <T>({ payload }: { payload: unknown }) =>
        this.#answer(payload as { id: string; method: string; params?: unknown[] }) as T,
    )

    static async start(): Promise<Chain> {
        const chain = new Chain()
        const { svm } = chain
        const clock = svm.getClock()
        // Swaps fail with MathOverflow at timestamp 0, where LiteSVM starts.
        clock.unixTimestamp = 1_790_000_000n
        svm.setClock(clock)
        svm.addProgramFromFile(DBC, file(`fixtures/${BINARIES}/dbc.so`))
        svm.addProgramFromFile(DAMM_V2, file(`fixtures/${BINARIES}/damm_v2.so`))
        svm.addProgramFromFile(METAPLEX, file(`fixtures/${BINARIES}/metaplex.so`))
        svm.addProgramFromFile(SOLD_TO_EVERYONE_PROGRAM_ADDRESS, file('../target/deploy/sold_to_everyone.so'))
        // The DAMM v2 "customizable" config, copied from devnet.
        const { pubkey, account } = JSON.parse(readFileSync(file('fixtures/damm_customizable_config.json'), 'utf8'))
        chain.setAccount(pubkey, account.owner, new Uint8Array(Buffer.from(account.data[0], 'base64')))
        // Meteora's pool authority fronts rent during a migration. On live clusters it is funded.
        svm.airdrop(await deriveDbcPoolAuthority(), lamports(10n * SOL))
        return chain
    }

    async wallet(sol = 100n): Promise<KeyPairSigner> {
        const signer = await generateKeyPairSigner()
        this.svm.airdrop(signer.address, lamports(sol * SOL))
        return signer
    }

    data(address: Address): Uint8Array {
        const account = this.svm.getAccount(address)
        if (!account.exists) throw new Error(`${address} does not exist`)
        return new Uint8Array(account.data)
    }

    exists = (address: Address): boolean => this.svm.getAccount(address).exists

    setAccount(address: Address, owner: Address, data: Uint8Array): void {
        this.svm.setAccount({
            address,
            data,
            programAddress: owner,
            executable: false,
            lamports: lamports(this.svm.minimumBalanceForRentExemption(BigInt(data.length))),
            space: BigInt(data.length),
        })
    }

    get now(): bigint {
        return this.svm.getClock().unixTimestamp
    }

    wait(seconds: bigint): void {
        const clock = this.svm.getClock()
        clock.unixTimestamp += seconds
        this.svm.setClock(clock)
    }

    async send(instructions: readonly Instruction[], payer: KeyPairSigner, units = 1_400_000): Promise<Sent> {
        const transaction = await signTransactionMessageWithSigners(
            pipe(
                createTransactionMessage({ version: 0 }),
                (m) => setTransactionMessageFeePayerSigner(payer, m),
                (m) =>
                    setTransactionMessageLifetimeUsingBlockhash(
                        { blockhash: this.svm.latestBlockhash(), lastValidBlockHeight: 0n },
                        m,
                    ),
                (m) =>
                    appendTransactionMessageInstructions(
                        [getSetComputeUnitLimitInstruction({ units }), ...instructions],
                        m,
                    ),
            ),
        )
        const bytes = Buffer.from(getBase64EncodedWireTransaction(transaction), 'base64').length
        if (bytes > 1232) throw new Error(`The transaction is ${bytes} bytes. The limit is 1232.`)
        const result = this.svm.sendTransaction(transaction)
        this.svm.expireBlockhash()
        if (result instanceof FailedTransactionMetadata) {
            const logs = result.meta().logs()
            throw new ProgramError(...failureCode(result, logs), logs.join('\n'))
        }
        return {
            meta: result,
            bytes,
            units: Number(result.computeUnitsConsumed()),
            events: result.logs().filter((line) => line.startsWith('Program data: ')),
        }
    }

    /** Just enough JSON-RPC for the Meteora SDK to read this chain. */
    #answer({ id, method, params = [] }: { id: string; method: string; params?: unknown[] }) {
        const context = { slot: Number(this.svm.getClock().slot) }
        const encode = (address: Address) => {
            const account = this.svm.getAccount(address)
            if (!account.exists) return null
            return {
                lamports: account.lamports,
                owner: account.programAddress,
                data: [getBase64Decoder().decode(account.data), 'base64'],
                executable: account.executable,
                rentEpoch: 0,
                space: account.data.length,
            }
        }
        const result = () => {
            switch (method) {
                case 'getAccountInfo':
                    return { context, value: encode(params[0] as Address) }
                case 'getMultipleAccounts':
                    return { context, value: (params[0] as Address[]).map(encode) }
                case 'getSlot':
                    return context.slot
                case 'getBlockTime':
                    return Number(this.now)
                case 'getMinimumBalanceForRentExemption':
                    return Number(this.svm.minimumBalanceForRentExemption(BigInt(params[0] as number)))
                case 'getEpochInfo':
                    return { absoluteSlot: context.slot, blockHeight: context.slot, epoch: 0, slotIndex: 0, slotsInEpoch: 432000, transactionCount: null }
                case 'getProgramAccounts': {
                    type Filter = { dataSize?: number; memcmp?: { offset: number; bytes: string; encoding?: string } }
                    const { filters = [] } = (params[1] ?? {}) as { filters?: Filter[] }
                    return this.svm
                        .getProgramAccounts(params[0] as Address)
                        .filter(({ data }) =>
                            filters.every(({ dataSize, memcmp }) => {
                                if (!memcmp) return data.length === Number(dataSize)
                                const codec = memcmp.encoding === 'base64' ? getBase64Encoder() : getBase58Encoder()
                                return codec.encode(memcmp.bytes).every((byte, i) => data[Number(memcmp.offset) + i] === byte)
                            }),
                        )
                        .map(({ address }) => ({ pubkey: address, account: encode(address) }))
                }
                default:
                    throw new Error(`The test chain does not answer ${method}`)
            }
        }
        return { jsonrpc: '2.0', id, result: result() }
    }
}

/** Reads the custom error code from the failure itself, not from the text of the logs. */
function failureCode(result: FailedTransactionMetadata, logs: string[]): [number | null, number | null] {
    const error = result.err() as { index?: number; err?: () => { code?: number } }
    const inner = typeof error.err === 'function' ? error.err() : undefined
    if (typeof inner?.code === 'number') return [inner.code, error.index ?? null]
    const line = logs.findLast((entry) => /custom program error: 0x/.test(entry))
    return [line ? parseInt(line.split('0x')[1]!, 16) : null, error.index ?? null]
}
