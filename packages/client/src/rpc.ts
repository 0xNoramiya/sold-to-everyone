/** A connection to an RPC that keeps within its limits, and waits when it is told to. */
import {
    createDefaultRpcTransport, createSolanaRpcFromTransport, isSolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
    type Rpc, type RpcTransport, type SolanaRpcApi,
} from '@solana/kit'

const WINDOW = 10_000
/**
 * Solana's public RPCs allow only a few of these calls every ten seconds. The numbers are a little
 * under what their `x-ratelimit-method-limit` header said in December 2026. Refused calls count
 * too, so it is much quicker to wait for a turn than to ask again.
 */
const PUBLIC_LIMITS: Record<string, number> = {
    getSignatureStatuses: 8, getSignaturesForAddress: 8, getTransaction: 8, getProgramAccounts: 8, sendTransaction: 16,
}
const isPublic = (url: string) => /^https:\/\/api\.(devnet|testnet|mainnet-beta)\.solana\.com(\/|$)/.test(url)

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** How long a busy server wants us to wait. Null when the error is about something else. */
function busyFor(error: unknown, tries: number): number | null {
    if (!isSolanaError(error, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR)) return null
    const { statusCode, headers } = error.context
    if (statusCode === 429) return Math.min(Number(headers.get('retry-after')) || 10, 15) * 1_000
    return statusCode === 502 || statusCode === 503 || statusCode === 504 ? 1_000 * (tries + 1) : null
}

/**
 * Wraps a transport. Asking twice is harmless: reads change nothing, and the chain takes a signed
 * transaction only once.
 */
export function patient(transport: RpcTransport, limits: Record<string, number> = {}, tries = 4): RpcTransport {
    const turns = new Map<string, number[]>()
    async function takeTurn(method: string): Promise<void> {
        const most = limits[method]
        if (!most) return
        const taken = turns.get(method) ?? []
        const now = Date.now()
        const start = Math.max(now, (taken.at(-most) ?? -Infinity) + WINDOW)
        turns.set(method, [...taken, start].slice(-most))
        if (start > now) await pause(start - now)
    }
    return async <TResponse>(config: Parameters<RpcTransport>[0]) => {
        const { method = '' } = (config.payload ?? {}) as { method?: string }
        for (let round = 0; ; round++) {
            await takeTurn(method)
            config.signal?.throwIfAborted()
            try {
                return await transport<TResponse>(config)
            } catch (error) {
                const wait = round + 1 < tries ? busyFor(error, round) : null
                if (wait === null) throw error
                await pause(wait)
            }
        }
    }
}

export function rpcAt(url: string): Rpc<SolanaRpcApi> {
    return createSolanaRpcFromTransport(patient(createDefaultRpcTransport({ url }), isPublic(url) ? PUBLIC_LIMITS : {})) as Rpc<SolanaRpcApi>
}
