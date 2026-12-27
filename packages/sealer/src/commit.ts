import { sha1 } from '@noble/hashes/legacy.js'
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes, type Bytes } from './bytes.js'
import type { WorkFile } from './pack.js'

/**
 * Proves that a set of files is one exact git commit, without git and without the repository.
 *
 * A commit's name is the hash of a short text. That text names a tree, and a tree's name is the
 * hash of the names, modes and contents of its files. So the commit text and the files are enough.
 */
export type CommitFacts = {
    /** The commit's name. */
    commit: string
    /** The text that hashes to it: tree, parent, author, message. */
    'commit text': string
    /** Files with the executable bit, one per line. Git hashes the bit, and a list of files has no place for it. */
    'runnable files': string
}

export const isCommitFacts = (facts: Record<string, string>): facts is CommitFacts & Record<string, string> =>
    typeof facts['commit'] === 'string' && typeof facts['commit text'] === 'string' && typeof facts['runnable files'] === 'string'

const objectHash = (type: 'blob' | 'tree' | 'commit', data: Bytes): string => bytesToHex(sha1(concatBytes(utf8ToBytes(`${type} ${data.length}\0`), data)))

type Folder = Map<string, Folder | { hash: string; mode: string }>

function treeHash(folder: Folder): string {
    const entries = [...folder].map(([name, entry]) => {
        const isFolder = entry instanceof Map
        return {
            // Git sorts by bytes, and as if a folder's name ended in a slash.
            order: utf8ToBytes(isFolder ? `${name}/` : name),
            data: concatBytes(utf8ToBytes(`${isFolder ? '40000' : entry.mode} ${name}\0`), hexToBytes(isFolder ? treeHash(entry) : entry.hash)),
        }
    })
    entries.sort(({ order: a }, { order: b }) => {
        const at = a.findIndex((byte, i) => byte !== b[i])
        return at < 0 ? a.length - b.length : a[at]! - (b[at] ?? -1)
    })
    return objectHash('tree', concatBytes(...entries.map(({ data }) => data)))
}

/** Whether these files are the commit that the facts name. */
export function matchesCommit(files: readonly WorkFile[], facts: CommitFacts): boolean {
    if (objectHash('commit', utf8ToBytes(facts['commit text'])) !== facts.commit) return false
    const runnable = new Set(facts['runnable files'].split('\n').filter(Boolean))
    const root: Folder = new Map()
    for (const { path, data } of files) {
        const names = path.split('/')
        const last = names.pop()!
        let folder = root
        for (const name of names) {
            const next = folder.get(name) ?? new Map()
            if (!(next instanceof Map)) return false
            folder.set(name, next)
            folder = next
        }
        folder.set(last, { hash: objectHash('blob', data), mode: runnable.has(path) ? '100755' : '100644' })
    }
    return facts['commit text'].startsWith(`tree ${treeHash(root)}\n`)
}
