/**
 * A random slice of a PNG or an MP3 means nothing to a person. Media is therefore sealed
 * uncompressed, in formats where any slice of bytes is a visible patch of the picture or an
 * audible stretch of the sound, and ordinary programs can still open the finished file.
 */
import { concatBytes, u16le, u32le, type Bytes } from './bytes.js'

export type Media =
    | { kind: 'tiles'; width: number; height: number; tile: number; dataOffset: number }
    | { kind: 'pcm16'; rate: number; channels: number; dataOffset: number }

/** Uncompressed RGB. 64 pixels square is 12 KiB, so a 16 KiB piece always holds most of a tile. */
export const TILE = 64
const TILE_BYTES = TILE * TILE * 3

/** Writes an RGB picture as an uncompressed, tiled TIFF. */
export function rgbToTiff(width: number, height: number, rgb: Bytes): { data: Bytes; media: Media } {
    if (rgb.length !== width * height * 3) throw new Error('The picture has the wrong number of pixels')
    const across = Math.ceil(width / TILE)
    const down = Math.ceil(height / TILE)
    const count = across * down

    const entries: [tag: number, type: 3 | 4, count: number, value: number][] = []
    const entryCount = 11
    const tables = 8 + 2 + entryCount * 12 + 4
    const bitsAt = tables
    const offsetsAt = bitsAt + 6
    const sizesAt = offsetsAt + count * 4
    const dataOffset = sizesAt + count * 4
    entries.push([256, 4, 1, width], [257, 4, 1, height], [258, 3, 3, bitsAt], [259, 3, 1, 1], [262, 3, 1, 2])
    entries.push([277, 3, 1, 3], [284, 3, 1, 1], [322, 3, 1, TILE], [323, 3, 1, TILE])
    entries.push([324, 4, count, count === 1 ? dataOffset : offsetsAt], [325, 4, count, count === 1 ? TILE_BYTES : sizesAt])

    const chunks: Bytes[] = [new Uint8Array([0x49, 0x49, 42, 0]), u32le(8), u16le(entryCount)]
    for (const [tag, type, n, value] of entries) chunks.push(u16le(tag), u16le(type), u32le(n), u32le(value))
    chunks.push(u32le(0), u16le(8), u16le(8), u16le(8))
    for (let i = 0; i < count; i++) chunks.push(u32le(dataOffset + i * TILE_BYTES))
    for (let i = 0; i < count; i++) chunks.push(u32le(TILE_BYTES))

    for (let ty = 0; ty < down; ty++) {
        for (let tx = 0; tx < across; tx++) {
            const tile = new Uint8Array(TILE_BYTES)
            for (let y = 0; y < TILE; y++) {
                // Edge pixels repeat past the border, so tiles on the edge carry no blank filler.
                const sourceY = Math.min(ty * TILE + y, height - 1)
                for (let x = 0; x < TILE; x++) {
                    const sourceX = Math.min(tx * TILE + x, width - 1)
                    const from = (sourceY * width + sourceX) * 3
                    tile.set(rgb.subarray(from, from + 3), (y * TILE + x) * 3)
                }
            }
            chunks.push(tile)
        }
    }
    return { data: concatBytes(...chunks), media: { kind: 'tiles', width, height, tile: TILE, dataOffset } }
}

/** Writes 16-bit samples as a plain WAV file. */
export function pcmToWav(rate: number, channels: number, samples: Int16Array): { data: Bytes; media: Media } {
    const body = new Uint8Array(samples.length * 2)
    const view = new DataView(body.buffer)
    samples.forEach((sample, i) => view.setInt16(i * 2, sample, true))
    const text = (value: string) => new TextEncoder().encode(value)
    const header = concatBytes(
        text('RIFF'), u32le(36 + body.length), text('WAVEfmt '), u32le(16),
        u16le(1), u16le(channels), u32le(rate), u32le(rate * channels * 2), u16le(channels * 2), u16le(16),
        text('data'), u32le(body.length),
    )
    return { data: concatBytes(header, body), media: { kind: 'pcm16', rate, channels, dataOffset: header.length } }
}

export type Pixels = { x: number; y: number; width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> }

/** The tiles that a slice of a tiled picture touches. Missing pixels stay transparent. */
export function tilesInSlice(media: Extract<Media, { kind: 'tiles' }>, fileOffset: number, slice: Bytes): Pixels[] {
    const size = media.tile * media.tile * 3
    const across = Math.ceil(media.width / media.tile)
    const tiles = new Map<number, Pixels>()
    for (let i = 0; i < slice.length; i++) {
        const at = fileOffset + i - media.dataOffset
        if (at < 0) continue
        const index = Math.floor(at / size)
        const pixel = Math.floor((at % size) / 3)
        let tile = tiles.get(index)
        if (!tile) {
            tile = {
                x: (index % across) * media.tile,
                y: Math.floor(index / across) * media.tile,
                width: media.tile,
                height: media.tile,
                rgba: new Uint8ClampedArray(media.tile * media.tile * 4),
            }
            tiles.set(index, tile)
        }
        tile.rgba[pixel * 4 + (at % 3)] = slice[i]!
        if (at % 3 === 2) tile.rgba[pixel * 4 + 3] = 255
    }
    return [...tiles.values()]
}

/** A slice of a WAV file, cut to whole samples and wrapped so a browser can play it. */
export function soundInSlice(media: Extract<Media, { kind: 'pcm16' }>, fileOffset: number, slice: Bytes): Bytes | null {
    const frame = media.channels * 2
    const into = Math.max(0, media.dataOffset - fileOffset)
    const at = fileOffset + into - media.dataOffset
    const start = into + ((frame - (at % frame)) % frame)
    const length = Math.floor((slice.length - start) / frame) * frame
    if (length <= 0) return null
    const view = new DataView(slice.buffer, slice.byteOffset + start, length)
    const samples = Int16Array.from({ length: length / 2 }, (_, i) => view.getInt16(i * 2, true))
    return pcmToWav(media.rate, media.channels, samples).data
}
