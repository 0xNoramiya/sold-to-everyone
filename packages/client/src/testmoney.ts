/** Test money: a token that says in its own name that it is worth nothing. */
import { getCreateAccountInstruction, SYSTEM_PROGRAM_ADDRESS } from '@solana-program/system'
import { getInitializeMint2Instruction, getMintSize, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import { AccountRole, getAddressEncoder, getProgramDerivedAddress, type Address, type Instruction, type Rpc, type SolanaRpcApi, type TransactionSigner } from '@solana/kit'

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

/** There is no freeze authority, because lots refuse money that somebody can freeze. */
export async function createTestMoney(rpc: Rpc<SolanaRpcApi>, authority: TransactionSigner, mint: TransactionSigner, name = 'Test money, worth nothing'): Promise<Instruction[]> {
    const space = BigInt(getMintSize())
    const lamports = await rpc.getMinimumBalanceForRentExemption(space).send()
    return [
        getCreateAccountInstruction({ payer: authority, newAccount: mint, lamports, space, programAddress: TOKEN_PROGRAM_ADDRESS }),
        getInitializeMint2Instruction({ mint: mint.address, decimals: TEST_MONEY_DECIMALS, mintAuthority: authority.address }),
        await nameTheMint(mint.address, authority, name, 'tSOL'),
    ]
}
