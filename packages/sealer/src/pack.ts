import { compareBytes, concatBytes, u16le, u32le, u64le, utf8ToBytes, type Bytes } from './bytes.js'

/** One file of a work. Paths use forward slashes and are relative. */
export type WorkFile = { path: string; data: Bytes }

/** Where a file's contents sit in the packed stream. */
export type FileEntry = { path: string; size: number; offset: number }

const MAGIC = utf8ToBytes('S2EPACK1')
const FILE_HEADER = 2 + 8

/** Rejects anything that could write outside the folder a buyer unpacks into. */
export function checkPath(path: string): string {
    const normal = path.normalize('NFC')
    const parts = normal.split('/')
    if (
        normal === '' ||
        normal.includes('\\') ||
        normal.includes('\0') ||
        /^[a-zA-Z]:/.test(normal) ||
        parts.some((part) => part === '' || part === '.' || part === '..')
    ) {
        throw new Error(`Bad file path: ${JSON.stringify(path)}`)
    }
    if (utf8ToBytes(normal).length > 0xffff) throw new Error('File path is too long')
    return normal
}

/**
 * Packs files into one stream. The same files always give the same bytes: paths are
 * normalised and sorted, and nothing about the machine or the time is recorded.
 */
export function pack(files: readonly WorkFile[]): { stream: Bytes; entries: FileEntry[] } {
    if (files.length === 0) throw new Error('There is nothing to seal')
    const sorted = files
        .map(({ path, data }) => ({ path: checkPath(path), data }))
        .map((file) => ({ ...file, name: utf8ToBytes(file.path) }))
        .sort((a, b) => compareBytes(a.name, b.name))

    const chunks: Bytes[] = [MAGIC, u32le(sorted.length)]
    const entries: FileEntry[] = []
    let offset = MAGIC.length + 4
    for (const [i, file] of sorted.entries()) {
        if (i > 0 && sorted[i - 1]!.path === file.path) throw new Error(`Two files are called ${file.path}`)
        chunks.push(u16le(file.name.length), u64le(BigInt(file.data.length)), file.name, file.data)
        offset += FILE_HEADER + file.name.length
        entries.push({ path: file.path, size: file.data.length, offset })
        offset += file.data.length
    }
    return { stream: concatBytes(...chunks), entries }
}

/** The stream layout that a list of paths and sizes must have. */
export function layout(files: readonly { path: string; size: number }[]): { entries: FileEntry[]; length: number } {
    let offset = MAGIC.length + 4
    const entries = files.map(({ path, size }) => {
        offset += FILE_HEADER + utf8ToBytes(path).length
        const entry = { path, size, offset }
        offset += size
        return entry
    })
    return { entries, length: offset }
}

export function unpack(stream: Bytes): WorkFile[] {
    const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength)
    const take = (from: number, size: number) => {
        if (from + size > stream.length) throw new Error('The packed work is cut short')
        return stream.subarray(from, from + size)
    }
    if (compareBytes(take(0, MAGIC.length), MAGIC) !== 0) throw new Error('This is not a packed work')
    take(MAGIC.length, 4)
    const count = view.getUint32(MAGIC.length, true)
    let at = MAGIC.length + 4
    const files: WorkFile[] = []
    const seen = new Set<string>()
    for (let i = 0; i < count; i++) {
        take(at, FILE_HEADER)
        const nameLength = view.getUint16(at, true)
        const size = view.getBigUint64(at + 2, true)
        if (size > BigInt(stream.length)) throw new Error('The packed work is cut short')
        at += FILE_HEADER
        const name = new TextDecoder('utf-8', { fatal: true }).decode(take(at, nameLength))
        if (checkPath(name) !== name || seen.has(name)) throw new Error(`Bad file path: ${JSON.stringify(name)}`)
        seen.add(name)
        at += nameLength
        files.push({ path: name, data: take(at, Number(size)).slice() })
        at += Number(size)
    }
    if (at !== stream.length) throw new Error('There are extra bytes after the packed work')
    return files
}
