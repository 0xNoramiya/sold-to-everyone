/** Shared by the scripts. Run them with Node 22.18 or newer, after `pnpm build`. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { clusterOf, type Cluster } from '@sold-to-everyone/client'
import { getCreateAccountInstruction, getTransferSolInstruction, SYSTEM_PROGRAM_ADDRESS } from '@solana-program/system'
import {
    getCreateAssociatedTokenIdempotentInstruction, getInitializeMint2Instruction, getMintSize, getMintToInstruction, TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token'
import {
    AccountRole, createKeyPairSignerFromBytes, createSolanaRpc, getAddressEncoder, getProgramDerivedAddress,
    type Address, type Instruction, type KeyPairSigner, type Rpc, type SolanaRpcApi, type TransactionSigner,
} from '@solana/kit'
import { tokenAccount } from '@sold-to-everyone/client'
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

const METADATA = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s' as Address

/** Metaplex has no client for Kit that we want to depend on, and this is one instruction. */
async function nameTheMint(mint: Address, authority: TransactionSigner, name: string, symbol: string): Promise<Instruction> {
    const encode = getAddressEncoder().encode
    const [metadata] = await getProgramDerivedAddress({ programAddress: METADATA, seeds: ['metadata', encode(METADATA), encode(mint)] })
    const text = (value: string) => {
        const bytes = new TextEncoder().encode(value)
        return [...new Uint8Array(new Uint32Array([bytes.length]).buffer), ...bytes]
    }
    const CREATE_METADATA_V3 = 33
    const none = 0
    return {
        programAddress: METADATA,
        accounts: [
            { address: metadata, role: AccountRole.WRITABLE },
            { address: mint, role: AccountRole.READONLY },
            { address: authority.address, role: AccountRole.READONLY_SIGNER, signer: authority } as never,
            { address: authority.address, role: AccountRole.WRITABLE_SIGNER, signer: authority } as never,
            { address: authority.address, role: AccountRole.READONLY },
            { address: SYSTEM_PROGRAM_ADDRESS, role: AccountRole.READONLY },
        ],
        data: Uint8Array.from([CREATE_METADATA_V3, ...text(name), ...text(symbol), ...text(''), 0, 0, none, none, none, 0, none]),
    }
}

export const TEST_MONEY_DECIMALS = 9

/** Creates tSOL: a token that says in its own name that it is worth nothing. */
export async function createTestMoney(rpc: Chain, authority: KeyPairSigner, mint: KeyPairSigner): Promise<Instruction[]> {
    const space = BigInt(getMintSize())
    const lamports = await rpc.getMinimumBalanceForRentExemption(space).send()
    return [
        getCreateAccountInstruction({ payer: authority, newAccount: mint, lamports, space, programAddress: TOKEN_PROGRAM_ADDRESS }),
        getInitializeMint2Instruction({ mint: mint.address, decimals: TEST_MONEY_DECIMALS, mintAuthority: authority.address }),
        await nameTheMint(mint.address, authority, 'Test money, worth nothing', 'tSOL'),
    ]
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
