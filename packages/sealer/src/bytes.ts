import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'

export { bytesToHex, concatBytes, hexToBytes, utf8ToBytes }

export type Bytes = Uint8Array

export function u16le(value: number): Bytes {
    const out = new Uint8Array(2)
    new DataView(out.buffer).setUint16(0, value, true)
    return out
}

export function u32le(value: number): Bytes {
    const out = new Uint8Array(4)
    new DataView(out.buffer).setUint32(0, value, true)
    return out
}

export function u64le(value: bigint): Bytes {
    const out = new Uint8Array(8)
    new DataView(out.buffer).setBigUint64(0, value, true)
    return out
}

export function equalBytes(a: Bytes, b: Bytes): boolean {
    return a.length === b.length && a.every((byte, i) => byte === b[i])
}

export function compareBytes(a: Bytes, b: Bytes): number {
    const shared = Math.min(a.length, b.length)
    for (let i = 0; i < shared; i++) {
        if (a[i] !== b[i]) return a[i]! - b[i]!
    }
    return a.length - b.length
}
