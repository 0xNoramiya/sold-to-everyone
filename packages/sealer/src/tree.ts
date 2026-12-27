import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, equalBytes, u32le, type Bytes } from './bytes.js'

const LEAF = new Uint8Array([0])
const NODE = new Uint8Array([1])
const PADDING = sha256(new Uint8Array([2]))

export const leaf = (index: number, value: Bytes) => sha256(concatBytes(LEAF, u32le(index), value))
const node = (left: Bytes, right: Bytes) => sha256(concatBytes(NODE, left, right))

/** Every row of the tree, leaves first. Rows are padded up to the next power of two. */
export function buildTree(values: readonly Bytes[]): Bytes[][] {
    let width = 1
    while (width < values.length) width *= 2
    let row = values.map((value, i) => leaf(i, value))
    while (row.length < width) row.push(PADDING)
    const rows = [row]
    while (row.length > 1) {
        row = Array.from({ length: row.length / 2 }, (_, i) => node(row[2 * i]!, row[2 * i + 1]!))
        rows.push(row)
    }
    return rows
}

export const rootOf = (rows: Bytes[][]): Bytes => rows.at(-1)![0]!

export function proofFor(rows: Bytes[][], index: number): Bytes[] {
    return rows.slice(0, -1).map((row, level) => row[(index >> level) ^ 1]!)
}

export function verifyProof(root: Bytes, count: number, index: number, value: Bytes, proof: readonly Bytes[]): boolean {
    const height = Math.ceil(Math.log2(count))
    if (index < 0 || index >= count || proof.length !== height) return false
    let hash = leaf(index, value)
    proof.forEach((sibling, level) => {
        hash = (index >> level) & 1 ? node(sibling, hash) : node(hash, sibling)
    })
    return equalBytes(hash, root)
}
