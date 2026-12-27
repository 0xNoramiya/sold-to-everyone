import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, type Bytes } from './bytes.js'
import type { StoredPart } from './manifest.js'
import { TAG_BYTES } from './seal.js'

/** Somewhere to put bytes. `put` returns an address that `fetchUri` can read later. */
export interface Storage {
    readonly name: string
    put(bytes: Bytes, contentType: string): Promise<string>
}

export type FetchUri = (uri: string) => Promise<Bytes>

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
    const downloaded = await Promise.all(parts.map(async (part) => splitPart(part, await fetchUri(part.uri), pieceSize)))
    return downloaded.flat()
}

/** Arweave has many front doors. Any of them serves the same bytes, and the hashes decide. */
export const GATEWAYS = ['https://arweave.net', 'https://ar-io.dev', 'https://permagate.io']

export async function fetchHttp(uri: string): Promise<Bytes> {
    const urls = uri.startsWith('ar://') ? GATEWAYS.map((gateway) => `${gateway}/${uri.slice(5)}`) : [uri]
    let failure: unknown
    for (const url of urls) {
        try {
            const response = await fetch(url)
            if (response.ok) return new Uint8Array(await response.arrayBuffer())
            failure = new Error(`${url} answered ${response.status}`)
        } catch (error) {
            failure = error
        }
    }
    throw failure
}
