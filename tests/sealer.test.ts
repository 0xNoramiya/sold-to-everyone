import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { folderStorage, loadMasterKey, readCommit, readFolder, saveMasterKey } from '@sold-to-everyone/sealer/node'
import {
    buildTree, bytesToHex, checkPath, choosePieces, cipherRoot, decodeManifest, decryptPiece, describePiece, downloadPieces,
    draw, encodeManifest, hashManifest, layout, matchesCommit, matchesKeyRoot, MAX_PART, MAX_STREAM, MIN_STREAM, newMasterKey, pack, PIECE_SIZES,
    pcmToWav, pieceKey, previewProof, rgbToTiff, rootOf, seal, sliceToText, split, unpack, unseal, uploadPieces, verifyProof,
    type Manifest, type WorkFile,
} from './helpers/sealer.js'

const lot = new Uint8Array(32).fill(7)
const key = new Uint8Array(32).fill(9)
const filled = (size: number, seed = 1) => {
    const data = new Uint8Array(size)
    let state = seed
    for (let i = 0; i < size; i++) data[i] = (state = (state * 1103515245 + 12345) & 0x7fffffff) >> 16
    return data
}
/** One file whose packed stream is exactly `size` bytes. */
const streamOf = (size: number) => pack([{ path: 'a', data: filled(size - 12 - 10 - 1) }]).stream
const temporary = () => mkdtempSync(join(tmpdir(), 's2e-'))

describe('packing', () => {
    test('the same files give the same bytes, in any order', () => {
        const files: WorkFile[] = [
            { path: 'b/2.txt', data: filled(500) },
            { path: 'a.txt', data: new Uint8Array() },
            { path: 'b/1.txt', data: filled(10, 2) },
            { path: 'Ünïcode/日本語 🔨.txt', data: filled(33) },
        ]
        const first = pack(files)
        const second = pack([...files].reverse())
        expect(bytesToHex(first.stream)).toBe(bytesToHex(second.stream))
        expect(unpack(first.stream)).toEqual([...files].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path))))
        expect(layout(first.entries)).toEqual({ entries: first.entries, length: first.stream.length })
    })

    test('one accent, two spellings, one path', () => {
        const composed = pack([{ path: 'caf\u00e9', data: filled(5) }])
        const decomposed = pack([{ path: 'cafe\u0301', data: filled(5) }])
        expect(bytesToHex(composed.stream)).toBe(bytesToHex(decomposed.stream))
        expect(() => pack([{ path: 'caf\u00e9', data: filled(1) }, { path: 'cafe\u0301', data: filled(1) }])).toThrow('Two files')
    })

    test.each(['../x', '/etc/passwd', 'a//b', 'a/../b', 'a\\b', 'C:/x', '', './a', 'a\0b'])('refuses the path %j', (path) => {
        expect(() => checkPath(path)).toThrow('Bad file path')
    })

    test('refuses a packed stream that was cut, stretched or rewritten to escape', () => {
        const { stream } = pack([{ path: 'aa/bb', data: filled(100) }])
        expect(() => unpack(stream.subarray(0, stream.length - 1))).toThrow('cut short')
        expect(() => unpack(new Uint8Array([...stream, 0]))).toThrow('extra bytes')
        const hostile = stream.slice()
        hostile.set(new TextEncoder().encode('../bb'), 22)
        expect(() => unpack(hostile)).toThrow('Bad file path')
    })
})

describe('sealing', () => {
    test.each(PIECE_SIZES.flatMap((size) => [[size, 64], [size, 512]] as const))('%i byte pieces, %i of them', (size, pieces) => {
        // At 64 pieces the last one is a single byte. Bigger sizes only start where smaller ones stop.
        const length = pieces === 512 ? size * 512 : size * 63 + 1
        const chosen = choosePieces(length)
        if (pieces === 512) expect(chosen).toEqual({ pieceSize: size, pieces: 512 })
        const stream = filled(length)
        const plain = split(stream, size)
        expect(plain).toHaveLength(pieces)
        expect(plain.slice(0, -1).every((piece) => piece.length === size)).toBe(true)
        const sealed = seal(stream, lot, key)
        expect(bytesToHex(unseal(sealed.ciphers, lot, key)) === bytesToHex(stream)).toBe(true)
    })

    test('limits', () => {
        expect(choosePieces(MIN_STREAM)).toEqual({ pieceSize: 1024, pieces: 64 })
        expect(choosePieces(512 * 1024 + 1)).toEqual({ pieceSize: 4096, pieces: 129 })
        expect(choosePieces(MAX_STREAM)).toEqual({ pieceSize: 65536, pieces: 512 })
        expect(() => choosePieces(MIN_STREAM - 1)).toThrow('smallest lot')
        expect(() => choosePieces(MAX_STREAM + 1)).toThrow('largest lot')
    })

    test('same input and key, same roots', () => {
        const stream = streamOf(70_000)
        const [a, b] = [seal(stream, lot, key), seal(stream, lot, key)]
        expect([bytesToHex(a.keyRoot), bytesToHex(a.cipherRoot)]).toEqual([bytesToHex(b.keyRoot), bytesToHex(b.cipherRoot)])
        expect(bytesToHex(seal(stream, lot, newMasterKey()).keyRoot)).not.toBe(bytesToHex(a.keyRoot))
        expect(bytesToHex(seal(stream, new Uint8Array(32), key).keyRoot)).not.toBe(bytesToHex(a.keyRoot))
    })

    test('a flipped byte is caught by the root and by the cipher', () => {
        const sealed = seal(streamOf(70_000), lot, key)
        const ciphers = sealed.ciphers.map((cipher) => cipher.slice())
        ciphers[40]![3]! ^= 1
        expect(bytesToHex(cipherRoot(ciphers))).not.toBe(bytesToHex(sealed.cipherRoot))
        expect(() => decryptPiece(lot, 40, pieceKey(lot, 40, key), ciphers[40]!)).toThrow()
        expect(() => decryptPiece(lot, 41, pieceKey(lot, 40, key), sealed.ciphers[40]!)).toThrow()
        expect(() => decryptPiece(new Uint8Array(32), 40, pieceKey(lot, 40, key), sealed.ciphers[40]!)).toThrow()
    })

    test.each([64, 65, 100, 512])('proofs over %i pieces', (pieces) => {
        const values = Array.from({ length: pieces }, (_, i) => pieceKey(lot, i, key))
        const root = rootOf(buildTree(values))
        for (const index of [0, 1, 63, pieces - 1]) {
            const { key: opened, proof } = previewProof(lot, pieces, key, index)
            expect(verifyProof(root, pieces, index, opened, proof)).toBe(true)
            expect(verifyProof(root, pieces, index ^ 1, opened, proof)).toBe(false)
            expect(verifyProof(root, pieces, index, opened, proof.slice(1))).toBe(false)
        }
        expect(matchesKeyRoot(lot, pieces, key, root)).toBe(true)
    })

    test('the draw treats every piece alike', () => {
        const hits = new Array<number>(100).fill(0)
        for (let i = 0; i < 4000; i++) for (const piece of draw(filled(32, i + 1), lot, key, 100)) hits[piece]!++
        // 400 expected each. Six standard deviations is about 114.
        expect(Math.min(...hits)).toBeGreaterThan(286)
        expect(Math.max(...hits)).toBeLessThan(514)
    })
})

describe('storage', () => {
    const files = [{ path: 'text.txt', data: new TextEncoder().encode('Sold to everyone.\n'.repeat(9000)) }]

    test('upload, describe, download, open', async () => {
        const storage = folderStorage(temporary())
        const { stream, entries } = pack(files)
        const sealed = seal(stream, lot, key)
        const parts = await uploadPieces(storage, sealed.ciphers)
        const manifest: Manifest = {
            format: 's2e/1', lot: 'x', title: 't', author: 'a', description: '', license: 'CC0-1.0', facts: {}, name: 'n', symbol: 's',
            files: entries.map(({ path, size }) => ({ path, size })), streamBytes: stream.length, pieces: sealed.pieces,
            pieceSize: sealed.pieceSize, keyRoot: bytesToHex(sealed.keyRoot), cipherRoot: bytesToHex(sealed.cipherRoot), parts,
        }
        const encoded = encodeManifest(manifest)
        expect(hashManifest(encoded)).toBe(hashManifest(encodeManifest({ ...manifest, facts: {} })))
        const read = decodeManifest(encoded)
        const ciphers = await downloadPieces(read.parts, read.pieceSize, storage.fetchUri)
        expect(ciphers).toHaveLength(sealed.pieces)
        expect(unpack(unseal(ciphers, lot, key))).toEqual(files)
        for (const part of parts) expect((await storage.fetchUri(part.uri)).length).toBeLessThanOrEqual(MAX_PART)

        const bad = { ...manifest, streamBytes: manifest.streamBytes + 1 }
        expect(() => decodeManifest(encodeManifest(bad))).toThrow('file list does not match the size')
        await expect(downloadPieces([{ ...parts[0]!, sha256: '00'.repeat(32) }], read.pieceSize, storage.fetchUri)).rejects.toThrow('changed in storage')
    })
})

describe('previews', () => {
    const manifest = (files: Manifest['files'], pieceSize = 1024) => ({ files, pieceSize })

    test('text cut in the middle of a character still reads', () => {
        const bytes = new TextEncoder().encode('日本語'.repeat(400))
        expect(sliceToText(bytes.subarray(1, 1000))).toContain('日本語')
        expect(sliceToText(filled(1000))).toBeNull()
    })

    test('says so when a piece is noise', () => {
        const { stream, entries } = pack([{ path: 'x.zip', data: filled(70_000) }])
        const preview = describePiece(manifest(entries), 5, stream.subarray(5 * 1024, 6 * 1024))
        expect(preview.readable).toBe(false)
        expect(preview.parts).toMatchObject([{ path: 'x.zip', shown: 'nothing' }])
    })

    test('any slice of a tiled picture shows pixels in the right place', () => {
        const [width, height] = [256, 192]
        const rgb = filled(width * height * 3)
        const { data, media } = rgbToTiff(width, height, rgb)
        const { stream, entries } = pack([{ path: 'art.tiff', data }])
        const files = entries.map(({ path, size }) => ({ path, size, media }))
        const preview = describePiece(manifest(files, 16384), 2, stream.subarray(2 * 16384, 3 * 16384))
        const [part] = preview.parts
        if (part?.shown !== 'picture') throw new Error('expected a picture')
        let checked = 0
        for (const tile of part.tiles) {
            for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
                const at = (y * 64 + x) * 4
                const [px, py] = [tile.x + x, tile.y + y]
                if (tile.rgba[at + 3] !== 255 || px >= width || py >= height || at < 8) continue
                expect(tile.rgba[at + 1]).toBe(rgb[(py * width + px) * 3 + 1])
                checked++
            }
        }
        expect(checked).toBeGreaterThan(3000)
    })

    test('ffprobe reads the picture and sound files we write', () => {
        const folder = temporary()
        writeFileSync(join(folder, 'a.tiff'), rgbToTiff(130, 70, filled(130 * 70 * 3)).data)
        writeFileSync(join(folder, 'a.wav'), pcmToWav(8000, 1, new Int16Array(16000)).data)
        const probe = (file: string, entries: string) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', `stream=${entries}`, '-of', 'csv=p=0', join(folder, file)]).toString().trim()
        expect(probe('a.tiff', 'width,height')).toBe('130,70')
        expect(probe('a.wav', 'sample_rate,duration')).toBe('8000,2.000000')
    })

    test('the picture can be read back from the TIFF tags alone', () => {
        const [width, height, rgb] = [130, 70, filled(130 * 70 * 3)]
        const { data } = rgbToTiff(width, height, rgb)
        const view = new DataView(data.buffer, data.byteOffset)
        const tags = new Map(
            Array.from({ length: view.getUint16(8, true) }, (_, i) => 10 + i * 12).map((at) => [
                view.getUint16(at, true),
                { count: view.getUint32(at + 4, true), value: view.getUint32(at + 8, true) },
            ]),
        )
        expect([...tags.keys()]).toEqual([...tags.keys()].sort((a, b) => a - b))
        const [tileWidth, tileHeight, offsets] = [tags.get(322)!.value, tags.get(323)!.value, tags.get(324)!]
        expect(offsets.count).toBe(Math.ceil(width / tileWidth) * Math.ceil(height / tileHeight))
        const read = new Uint8Array(rgb.length)
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const tile = Math.floor(y / tileHeight) * Math.ceil(width / tileWidth) + Math.floor(x / tileWidth)
            const from = view.getUint32(offsets.value + tile * 4, true) + ((y % tileHeight) * tileWidth + (x % tileWidth)) * 3
            read.set(data.subarray(from, from + 3), (y * width + x) * 3)
        }
        expect(Buffer.compare(Buffer.from(read), Buffer.from(rgb))).toBe(0)
    })

    test('any slice of a sound plays', () => {
        const { data, media } = pcmToWav(16000, 2, new Int16Array(new Uint8Array(filled(120_000)).buffer))
        const { stream, entries } = pack([{ path: 'song.wav', data }])
        const files = entries.map(({ path, size }) => ({ path, size, media }))
        for (const index of [0, 3]) {
            const [part] = describePiece(manifest(files, 16384), index, stream.subarray(index * 16384, (index + 1) * 16384)).parts
            if (part?.shown !== 'sound') throw new Error('expected sound')
            expect(part.seconds).toBeGreaterThan(0.2)
        }
    })
})

describe('the master key', () => {
    test('is saved once, readable only by its owner, and never in a git repo', () => {
        const folder = temporary()
        const path = join(folder, 'keys', 'lot.json')
        saveMasterKey(path, 'LotAddress', key)
        expect(statSync(path).mode & 0o777).toBe(0o600)
        expect(bytesToHex(loadMasterKey(path, 'LotAddress'))).toBe(bytesToHex(key))
        expect(() => loadMasterKey(path, 'Other')).toThrow('another lot')
        expect(() => saveMasterKey(path, 'LotAddress', key)).toThrow('never overwritten')
        chmodSync(path, 0o644)
        expect(() => loadMasterKey(path)).toThrow('other users')

        const repo = temporary()
        execFileSync('git', ['init', '-q', repo])
        mkdirSync(join(repo, 'deep'))
        expect(() => saveMasterKey(join(repo, 'deep', 'more', 'lot.json'), 'L', key)).toThrow('inside a git repo')
    })

    test('a sealed commit holds tracked files only', () => {
        const repo = temporary()
        const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args])
        git('init', '-q')
        writeFileSync(join(repo, 'code.ts'), 'export {}\n')
        git('add', '.')
        git('commit', '-qm', 'one')
        writeFileSync(join(repo, '.env'), 'SECRET=1\n')
        writeFileSync(join(repo, 'code.ts'), 'changed after the commit\n')
        const { hash, files } = readCommit(repo, 'HEAD')
        expect(hash).toHaveLength(40)
        expect(files.map(({ path, data }) => [path, new TextDecoder().decode(data)])).toEqual([['code.ts', 'export {}\n']])
        expect(readFolder(repo).map(({ path }) => path).sort()).toEqual(['.env', 'code.ts'])
    })

    test('released files prove which commit they are, without git', () => {
        const repo = temporary()
        const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args])
        git('init', '-q')
        // Names that sort differently as files and as folders, and one that is not ASCII.
        for (const path of ['a/z', 'a.b', 'a-b', 'a0', 'ab/c/d', 'ab/c.d', 'é/ü', 'empty', 'run.sh', 'Z']) {
            mkdirSync(dirname(join(repo, path)), { recursive: true })
            writeFileSync(join(repo, path), path === 'empty' ? '' : `${path}\n`)
        }
        chmodSync(join(repo, 'run.sh'), 0o755)
        git('add', '.')
        git('commit', '-qm', 'one')
        git('commit', '-qm', 'two, with a parent', '--allow-empty')
        const { hash, files, facts } = readCommit(repo, 'HEAD')
        expect(facts).toMatchObject({ commit: hash, 'runnable files': 'run.sh' })
        // The order in which files were packed does not matter.
        const released = unpack(pack(files).stream)
        expect(matchesCommit(released, facts)).toBe(true)

        const other = (change: (list: WorkFile[]) => WorkFile[]) => matchesCommit(change(released.map((file) => ({ ...file }))), facts)
        expect(other((list) => list.slice(1))).toBe(false)
        expect(other((list) => [...list, { path: 'extra', data: new Uint8Array(1) }])).toBe(false)
        expect(other((list) => list.map((file, i) => (i ? file : { ...file, data: new Uint8Array([1]) })))).toBe(false)
        expect(other((list) => list.map((file, i) => (i ? file : { ...file, path: `${file.path}x` })))).toBe(false)
        expect(matchesCommit(released, { ...facts, 'runnable files': '' })).toBe(false)
        expect(matchesCommit(released, { ...facts, commit: hash.replace(/^./, (digit) => (digit === '0' ? '1' : '0')) })).toBe(false)
        expect(matchesCommit(released, { ...facts, 'commit text': `${facts['commit text']} ` })).toBe(false)
    })
})
