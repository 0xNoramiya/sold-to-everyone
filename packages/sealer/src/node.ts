/** Things that need a file system: reading a folder, keeping the key, storing pieces on disk. */
import { sha256 } from '@noble/hashes/sha2.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { bytesToHex, hexToBytes, type Bytes } from './bytes.js'
import { matchesCommit, type CommitFacts } from './commit.js'
import { pcmToWav, rgbToTiff } from './media.js'
import type { Manifest } from './manifest.js'
import type { WorkFile } from './pack.js'
import { fetchHttp, type FetchUri, type Storage } from './storage.js'

export type SourceFile = WorkFile & { media?: Manifest['files'][number]['media'] }

export function readFolder(root: string): SourceFile[] {
    if (statSync(root).isFile()) return [{ path: root.split(sep).at(-1)!, data: new Uint8Array(readFileSync(root)) }]
    return readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .filter((path) => !relative(root, path).split(sep).includes('.git'))
        .map((path) => ({ path: relative(root, path).split(sep).join('/'), data: new Uint8Array(readFileSync(path)) }))
}

/** Only files that git tracks at one commit. Untracked secrets cannot slip in. */
export function readCommit(repo: string, commit: string): { hash: string; files: SourceFile[]; facts: CommitFacts } {
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { maxBuffer: 1 << 30 })
    const hash = git('rev-parse', '--verify', `${commit}^{commit}`).toString().trim()
    const runnable: string[] = []
    const files = git('ls-tree', '-r', '-z', hash)
        .toString()
        .split('\0')
        .filter(Boolean)
        .map((line) => {
            const [info, path] = line.split('\t') as [string, string]
            const [mode, type, object] = info.split(' ') as [string, string, string]
            if (type !== 'blob' || mode === '120000') throw new Error(`Cannot seal ${path}: links and submodules are not supported`)
            if (mode === '100755') runnable.push(path)
            return { path, data: new Uint8Array(git('cat-file', 'blob', object)) }
        })
    const facts = { commit: hash, 'commit text': git('cat-file', 'commit', hash).toString(), 'runnable files': runnable.join('\n') }
    // Fails for old repositories that use sha256 or another text encoding. Better now than after the sale.
    if (!matchesCommit(files, facts)) throw new Error('These files do not add up to that commit, so nobody could check it later')
    return { hash, files, facts }
}

const PICTURES = /\.(png|jpe?g|webp|bmp)$/i
const SOUNDS = /\.(mp3|ogg|flac|m4a|wav)$/i

/** Turns pictures and sound into forms where every slice can be previewed. Needs ffmpeg. */
export function makeSliceable(file: SourceFile, sourcePath: string): SourceFile {
    const run = (tool: string, args: string[]) => execFileSync(tool, args, { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] })
    const probe = (entries: string, stream: string) =>
        run('ffprobe', ['-v', 'error', '-select_streams', stream, '-show_entries', `stream=${entries}`, '-of', 'csv=p=0', sourcePath])
            .toString().trim().split('\n')[0]!.split(',').map(Number)
    if (PICTURES.test(file.path)) {
        const [width, height] = probe('width,height', 'v:0') as [number, number]
        const rgb = run('ffmpeg', ['-v', 'error', '-noautorotate', '-i', sourcePath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
        return { path: file.path.replace(PICTURES, '.tiff'), ...rgbToTiff(width, height, new Uint8Array(rgb)) }
    }
    if (SOUNDS.test(file.path)) {
        const [rate, channels] = probe('sample_rate,channels', 'a:0') as [number, number]
        const raw = run('ffmpeg', ['-v', 'error', '-i', sourcePath, '-f', 's16le', '-acodec', 'pcm_s16le', '-'])
        const samples = new Int16Array(new Uint8Array(raw).buffer)
        return { path: file.path.replace(SOUNDS, '.wav'), ...pcmToWav(rate, channels, samples) }
    }
    return file
}

/** The nearest existing parent of a path that git would track, or null. */
function enclosingRepo(path: string): string | null {
    let folder = resolve(path)
    while (!existsSync(folder)) folder = dirname(folder)
    folder = realpathSync(folder)
    for (;;) {
        if (existsSync(join(folder, '.git'))) return folder
        const parent = dirname(folder)
        if (parent === folder) return null
        folder = parent
    }
}

/** Saves the master key where only its owner can read it, and never inside a git repo. */
export function saveMasterKey(path: string, lot: string, masterKey: Bytes): void {
    const repo = enclosingRepo(dirname(resolve(path)))
    if (repo) throw new Error(`Refusing to save a master key inside a git repo (${repo}). Pick another folder.`)
    if (existsSync(path)) throw new Error(`${path} already exists. A master key is never overwritten.`)
    mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 })
    writeFileSync(path, `${JSON.stringify({ lot, masterKey: bytesToHex(masterKey) })}\n`, { mode: 0o600, flag: 'wx' })
    chmodSync(path, 0o600)
}

export function loadMasterKey(path: string, lot?: string): Bytes {
    if (statSync(path).mode & 0o077) throw new Error(`${path} can be read by other users. Run: chmod 600 ${path}`)
    const saved = JSON.parse(readFileSync(path, 'utf8')) as { lot: string; masterKey: string }
    if (lot && saved.lot !== lot) throw new Error(`${path} holds the key for another lot`)
    return hexToBytes(saved.masterKey)
}

/** Stores pieces as files named after their hash. For tests and rehearsals. */
export function folderStorage(folder: string): Storage & { fetchUri: FetchUri } {
    mkdirSync(folder, { recursive: true })
    return {
        name: `folder ${folder}`,
        async put(bytes) {
            const name = bytesToHex(sha256(bytes))
            writeFileSync(join(folder, name), bytes)
            return `sha256:${name}`
        },
        async fetchUri(uri) {
            if (!uri.startsWith('sha256:')) return fetchHttp(uri)
            const name = uri.slice(7)
            if (!/^[0-9a-f]{64}$/.test(name)) throw new Error(`Bad address: ${uri}`)
            return new Uint8Array(readFileSync(join(folder, name)))
        },
    }
}
