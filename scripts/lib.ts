/** Shared by the scripts. Run them with Node 22.18 or newer, after `pnpm build`. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { clusterOf, tokenAccount, type Cluster } from '@sold-to-everyone/client'
import { getTransferSolInstruction } from '@solana-program/system'
import { getCreateAssociatedTokenIdempotentInstruction, getMintToInstruction } from '@solana-program/token'
import {
    createKeyPairSignerFromBytes, createSolanaRpc, type Address, type Instruction, type KeyPairSigner, type Rpc, type SolanaRpcApi,
} from '@solana/kit'
import { webcrypto } from 'node:crypto'

export type Chain = Rpc<SolanaRpcApi>

export function connect(name: string): { cluster: Cluster; rpc: Chain } {
    if (name === 'mainnet') throw new Error('These scripts hand out test money. They never run on mainnet.')
    const cluster = clusterOf(name, { rpcUrl: process.env.S2E_RPC })
    return { cluster, rpc: createSolanaRpc(cluster.rpcUrl) as Chain }
}

export const loadWallet = (path: string): Promise<KeyPairSigner> =>
    createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8')) as number[]))

/** Loads a keypair file in Solana's own format, or makes one that only its owner can read. */
export async function walletAt(path: string): Promise<KeyPairSigner> {
    if (!existsSync(path)) {
        const pair = (await webcrypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
        const [pkcs8, raw] = await Promise.all([webcrypto.subtle.exportKey('pkcs8', pair.privateKey), webcrypto.subtle.exportKey('raw', pair.publicKey)])
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
        writeFileSync(path, JSON.stringify([...new Uint8Array(pkcs8).slice(-32), ...new Uint8Array(raw)]), { mode: 0o600, flag: 'wx' })
    }
    return loadWallet(path)
}

/** SOL for fees and test money to bid with. */
export async function giveTo(owner: Address, bank: KeyPairSigner, mint: Address, sol: bigint, testMoney: bigint): Promise<Instruction[]> {
    const token = await tokenAccount(owner, mint)
    return [
        ...(sol > 0n ? [getTransferSolInstruction({ source: bank, destination: owner, amount: sol })] : []),
        ...(testMoney > 0n
            ? [
                  getCreateAssociatedTokenIdempotentInstruction({ payer: bank, owner, mint, ata: token }),
                  getMintToInstruction({ mint, token, mintAuthority: bank, amount: testMoney }),
              ]
            : []),
    ]
}
