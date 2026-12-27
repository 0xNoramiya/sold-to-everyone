import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes, type Bytes } from './bytes.js'
import type { Media } from './media.js'
import { layout } from './pack.js'
import { MAX_PIECES, MIN_PIECES, PIECE_SIZES } from './seal.js'

export type ManifestFile = { path: string; size: number; media?: Media }

/** A run of encrypted pieces stored as one object. `sha256` lets a reader check it alone. */
export type StoredPart = { first: number; count: number; uri: string; sha256: string }

export type Manifest = {
    format: 's2e/1'
    lot: string
    title: string
    author: string
    description: string
    /** The licence everyone gets once the key is public. An SPDX name, or plain words. */
    license: string
    /** Free-form facts, for example the commit a codebase was sealed at. */
    facts: Record<string, string>
    files: ManifestFile[]
    streamBytes: number
    pieces: number
    pieceSize: number
    keyRoot: string
    cipherRoot: string
    parts: StoredPart[]
    /** Token metadata for the lot's coin. Wallets read these two. */
    name: string
    symbol: string
}

/** JSON with sorted keys and no spaces, so a manifest has exactly one hash. */
export function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
    if (value && typeof value === 'object') {
        const fields = Object.entries(value)
            .filter(([, field]) => field !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`)
        return `{${fields.join(',')}}`
    }
    return JSON.stringify(value)
}

export const encodeManifest = (manifest: Manifest): Bytes => utf8ToBytes(canonicalJson(manifest))
export const hashManifest = (bytes: Bytes): string => bytesToHex(sha256(bytes))

/** Parses a manifest from storage and checks that its numbers agree with each other. */
export function decodeManifest(bytes: Bytes): Manifest {
    const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Manifest
    const problems: string[] = []
    const check = (ok: boolean, problem: string) => void (ok || problems.push(problem))

    check(manifest.format === 's2e/1', 'unknown format')
    check(Array.isArray(manifest.files) && manifest.files.length > 0, 'no files listed')
    check(Array.isArray(manifest.parts) && manifest.parts.length > 0, 'no storage locations')
    if (problems.length === 0) {
        const { pieces, pieceSize, streamBytes } = manifest
        check((PIECE_SIZES as readonly number[]).includes(pieceSize), 'bad piece size')
        check(pieces >= MIN_PIECES && pieces <= MAX_PIECES, 'bad piece count')
        check(Math.ceil(streamBytes / pieceSize) === pieces, 'piece count does not match the size')
        check(layout(manifest.files).length === streamBytes, 'file list does not match the size')
        let next = 0
        for (const part of manifest.parts) {
            check(part.first === next && part.count > 0, 'storage parts do not line up')
            next = part.first + part.count
        }
        check(next === pieces, 'storage parts do not cover every piece')
    }
    if (problems.length > 0) throw new Error(`Bad manifest: ${problems.join(', ')}`)
    return manifest
}
