import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, type Bytes } from './bytes.js'
import type { StoredPart } from './manifest.js'
import { TAG_BYTES } from './seal.js'

/** Somewhere to put bytes. `put` returns an address that `fetchUri` can read later. */
export interface Storage {
    readonly name: string
    put(bytes: Bytes, contentType: string): Promise<string>
}

/** `fits` says whether the bytes are the right ones, so a source that serves junk can be skipped. */
export type FetchUri = (uri: string, fits?: (bytes: Bytes) => boolean) => Promise<Bytes>

/** Turbo stores items up to 105 KiB for free. 100 KiB leaves room for its own headers. */
export const MAX_PART = 100 * 1024

export async function uploadPieces(storage: Storage, ciphers: readonly Bytes[], onPart?: (done: number, total: number) => void): Promise<StoredPart[]> {
    const perPart = Math.max(1, Math.floor(MAX_PART / (ciphers[0]!.length)))
    const groups = Array.from({ length: Math.ceil(ciphers.length / perPart) }, (_, i) =>
        ciphers.slice(i * perPart, (i + 1) * perPart),
    )
    const parts: StoredPart[] = []
    for (const [i, group] of groups.entries()) {
        const bytes = concatBytes(...group)
        const uri = await storage.put(bytes, 'application/octet-stream')
        parts.push({ first: i * perPart, count: group.length, uri, sha256: bytesToHex(sha256(bytes)) })
        onPart?.(i + 1, groups.length)
    }
    return parts
}

/** Cuts one stored part back into encrypted pieces. */
export function splitPart(part: StoredPart, bytes: Bytes, pieceSize: number): Bytes[] {
    if (bytesToHex(sha256(bytes)) !== part.sha256) {
        throw new Error(`Pieces ${part.first} to ${part.first + part.count - 1} were changed in storage`)
    }
    const step = pieceSize + TAG_BYTES
    return Array.from({ length: part.count }, (_, i) => bytes.subarray(i * step, (i + 1) * step))
}

export async function downloadPieces(parts: readonly StoredPart[], pieceSize: number, fetchUri: FetchUri): Promise<Bytes[]> {
    const downloaded = await Promise.all(parts.map(async (part) =>
        splitPart(part, await fetchUri(part.uri, (bytes) => bytesToHex(sha256(bytes)) === part.sha256), pieceSize)))
    return downloaded.flat()
}

/**
 * Arweave has many front doors. Any of them serves the same bytes, and the hashes decide.
 * Turbo's own comes first, because the others take a while to notice a new file.
 */
export const GATEWAYS = ['https://turbo-gateway.com', 'https://arweave.net', 'https://ar-io.dev', 'https://permagate.io']
const NEXT_GATEWAY_AFTER = 2_000
const GIVE_UP_AFTER = 30_000

/**
 * Asks one gateway, and another every two seconds or as soon as one fails. The first right
 * answer wins. A slow or lying gateway costs time, never correctness.
 */
export async function fetchHttp(uri: string, fits: (bytes: Bytes) => boolean = () => true): Promise<Bytes> {
    const urls = uri.startsWith('ar://') ? GATEWAYS.map((gateway) => `${gateway}/${uri.slice(5)}`) : [uri]
    const stop = new AbortController()
    const ask = async (url: string): Promise<Bytes> => {
        const response = await fetch(url, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(GIVE_UP_AFTER)]) })
        if (!response.ok) throw new Error(`${url} answered ${response.status}`)
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!fits(bytes)) throw new Error(`${url} served something else than what was committed`)
        return bytes
    }
    let failed: Promise<unknown> = Promise.resolve()
    const answers = urls.map((url, i) => {
        const before = failed
        const answer = (async () => {
            if (i > 0) await Promise.race([before, new Promise((resolve) => setTimeout(resolve, i * NEXT_GATEWAY_AFTER))])
            return ask(url)
        })()
        // Settles when this one has failed. If it succeeds, nobody needs the next one.
        failed = answer.then(() => new Promise(() => undefined), () => undefined)
        return answer
    })
    try {
        return await Promise.any(answers)
    } catch (error) {
        const [first] = (error as AggregateError).errors as unknown[]
        throw first instanceof Error && first.name !== 'TimeoutError' ? first : new Error(`Storage did not answer for ${uri}`)
    } finally {
        stop.abort()
    }
}
