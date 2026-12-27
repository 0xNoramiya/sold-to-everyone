import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { clusterOf, type Cluster } from '@sold-to-everyone/client'
import { address, createKeyPairSignerFromBytes, createSolanaRpc, type Address, type KeyPairSigner, type Rpc, type SolanaRpcApi } from '@solana/kit'

export type Values = Record<string, string | boolean | undefined>

/** A mistake by the person typing. Shown without a stack trace. */
export class Usage extends Error {}

export function need(values: Values, name: string): string {
    const value = values[name]
    if (typeof value !== 'string' || value === '') throw new Usage(`--${name} is missing`)
    return value
}

export const optional = (values: Values, name: string): string | undefined => {
    const value = values[name]
    return typeof value === 'string' && value !== '' ? value : undefined
}

export function connect(values: Values): { cluster: Cluster; rpc: Rpc<SolanaRpcApi> } {
    const cluster = clusterOf(optional(values, 'cluster') ?? process.env.S2E_CLUSTER ?? 'devnet', {
        rpcUrl: optional(values, 'rpc') ?? process.env.S2E_RPC,
        allowMainnet: values['i-understand-mainnet-is-not-audited'] === true,
    })
    return { cluster, rpc: createSolanaRpc(cluster.rpcUrl) as Rpc<SolanaRpcApi> }
}

export async function loadWallet(path: string): Promise<KeyPairSigner> {
    let bytes: unknown
    try {
        bytes = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
        throw new Usage(`Cannot read a Solana keypair from ${path}`)
    }
    if (!Array.isArray(bytes) || bytes.length !== 64) throw new Usage(`${path} is not a Solana keypair file`)
    return createKeyPairSignerFromBytes(Uint8Array.from(bytes as number[]))
}

export function lotFrom(text: string | undefined): Address {
    if (!text) throw new Usage('Which lot? Give its address.')
    try {
        return address(text)
    } catch {
        throw new Usage(`${text} is not a Solana address`)
    }
}

/** Turns "12.5" into units of the token's smallest part. No floating point on money. */
export function units(text: string, decimals: number): bigint {
    const match = /^(\d+)(?:\.(\d+))?$/.exec(text)
    if (!match || (match[2]?.length ?? 0) > decimals) throw new Usage(`"${text}" is not an amount with at most ${decimals} decimals`)
    return BigInt(match[1]! + (match[2] ?? '').padEnd(decimals, '0'))
}

export async function ask(question: string): Promise<string> {
    if (!process.stdin.isTTY) throw new Usage(`This needs an answer from a person: ${question}`)
    const terminal = createInterface({ input: process.stdin, output: process.stdout })
    try {
        return (await terminal.question(`${question} `)).trim()
    } finally {
        terminal.close()
    }
}

export async function confirm(question: string, values: Values): Promise<void> {
    if (values.yes === true) return
    if ((await ask(`${question} Type yes to go on:`)).toLowerCase() !== 'yes') throw new Usage('Stopped. Nothing was sent.')
}
