import type { Bytes } from './bytes.js'
import type { Manifest } from './manifest.js'
import { soundInSlice, tilesInSlice, type Pixels } from './media.js'
import { layout } from './pack.js'

/** One file's share of a piece, in a form a person can judge. */
export type PreviewPart = {
    path: string
    fileOffset: number
    size: number
} & (
    | { shown: 'text'; text: string }
    | { shown: 'picture'; tiles: Pixels[] }
    | { shown: 'sound'; wav: Bytes; seconds: number }
    | { shown: 'image-file'; type: string; bytes: Bytes }
    | { shown: 'nothing' }
)

export type PiecePreview = { index: number; bytes: number; readable: boolean; parts: PreviewPart[] }

const SIGNATURES: [type: string, start: number[]][] = [
    ['image/png', [0x89, 0x50, 0x4e, 0x47]],
    ['image/jpeg', [0xff, 0xd8, 0xff]],
    ['image/gif', [0x47, 0x49, 0x46, 0x38]],
]

/** Decodes a slice of UTF-8 text that may begin or end in the middle of a character. */
export function sliceToText(slice: Bytes): string | null {
    let start = 0
    while (start < 3 && start < slice.length && (slice[start]! & 0xc0) === 0x80) start++
    for (let end = slice.length; end >= Math.max(start, slice.length - 3); end--) {
        try {
            const text = new TextDecoder('utf-8', { fatal: true }).decode(slice.subarray(start, end))
            // Control characters other than tab and line breaks mean this is not prose or code.
            const odd = [...text].filter((c) => c < ' ' && c !== '\n' && c !== '\r' && c !== '\t').length
            return odd * 100 <= text.length ? text : null
        } catch {
            continue
        }
    }
    return null
}

/** Says what is in one decrypted piece, and admits it when the answer is "nothing readable". */
export function describePiece(manifest: Pick<Manifest, 'files' | 'pieceSize'>, index: number, piece: Bytes): PiecePreview {
    const from = index * manifest.pieceSize
    const to = from + piece.length
    const parts: PreviewPart[] = []
    let readableBytes = 0
    for (const [i, entry] of layout(manifest.files).entries.entries()) {
        const start = Math.max(from, entry.offset)
        const end = Math.min(to, entry.offset + entry.size)
        if (start >= end) continue
        const slice = piece.subarray(start - from, end - from)
        const place = { path: entry.path, fileOffset: start - entry.offset, size: slice.length }
        const media = manifest.files[i]!.media
        const part = describeSlice(place, media, slice, slice.length === entry.size)
        if (part.shown !== 'nothing') readableBytes += slice.length
        parts.push(part)
    }
    return { index, bytes: piece.length, readable: readableBytes * 2 >= piece.length, parts }
}

function describeSlice(
    place: { path: string; fileOffset: number; size: number },
    media: Manifest['files'][number]['media'],
    slice: Bytes,
    whole: boolean,
): PreviewPart {
    if (media?.kind === 'tiles') {
        const tiles = tilesInSlice(media, place.fileOffset, slice)
        return tiles.length > 0 ? { ...place, shown: 'picture', tiles } : { ...place, shown: 'nothing' }
    }
    if (media?.kind === 'pcm16') {
        const wav = soundInSlice(media, place.fileOffset, slice)
        if (!wav) return { ...place, shown: 'nothing' }
        return { ...place, shown: 'sound', wav, seconds: (wav.length - 44) / (media.rate * media.channels * 2) }
    }
    const type = SIGNATURES.find(([, start]) => start.every((byte, i) => slice[i] === byte))?.[0]
    if (whole && type) return { ...place, shown: 'image-file', type, bytes: slice }
    const text = sliceToText(slice)
    return text === null ? { ...place, shown: 'nothing' } : { ...place, shown: 'text', text }
}
