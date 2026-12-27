import { sha256 } from '@noble/hashes/sha2.js'
export * from '@sold-to-everyone/sealer'
export const sha256Bytes = (bytes: Uint8Array): Uint8Array => sha256(bytes)
