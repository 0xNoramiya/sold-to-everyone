import { gcm } from '@noble/ciphers/aes.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, equalBytes, u32le, utf8ToBytes, type Bytes } from './bytes.js'
import { buildTree, proofFor, rootOf } from './tree.js'

export const PIECE_SIZES = [1024, 4096, 16384, 65536] as const
export const MIN_PIECES = 64
export const MAX_PIECES = 512
export const PREVIEWS = 10
export const TAG_BYTES = 16
/** One byte more than 63 full pieces of the smallest size. */
export const MIN_STREAM = (MIN_PIECES - 1) * PIECE_SIZES[0] + 1
export const MAX_STREAM = MAX_PIECES * PIECE_SIZES[3]

const PIECE_KEY_DOMAIN = utf8ToBytes('s2e:chunk:v1')
const DRAW_DOMAIN = utf8ToBytes('s2e:draw:v1')
/** Every piece has its own key, and each key is used once, so the nonce can be constant. */
const NONCE = new Uint8Array(12)

/** The smallest piece size that fits. Smaller pieces mean less is given away in previews. */
export function choosePieces(length: number): { pieceSize: number; pieces: number } {
    if (length < MIN_STREAM) {
        throw new Error(
            `This work is ${length} bytes packed. The smallest lot is ${MIN_STREAM} bytes, because ten previews would give away too much of anything shorter.`,
        )
    }
    const pieceSize = PIECE_SIZES.find((size) => Math.ceil(length / size) <= MAX_PIECES)
    if (!pieceSize) throw new Error(`This work is ${length} bytes packed. The largest lot is ${MAX_STREAM} bytes.`)
    return { pieceSize, pieces: Math.ceil(length / pieceSize) }
}

export function split(stream: Bytes, pieceSize: number): Bytes[] {
    return Array.from({ length: Math.ceil(stream.length / pieceSize) }, (_, i) =>
        stream.subarray(i * pieceSize, (i + 1) * pieceSize),
    )
}

export const pieceKey = (lot: Bytes, index: number, masterKey: Bytes): Bytes =>
    sha256(concatBytes(PIECE_KEY_DOMAIN, lot, u32le(index), masterKey))

const aad = (lot: Bytes, index: number) => concatBytes(lot, u32le(index))

export const encryptPiece = (lot: Bytes, index: number, key: Bytes, plain: Bytes): Bytes =>
    gcm(key, NONCE, aad(lot, index)).encrypt(plain)

/** Throws if the key, the lot, the number or a single bit of the piece is wrong. */
export const decryptPiece = (lot: Bytes, index: number, key: Bytes, cipher: Bytes): Bytes =>
    gcm(key, NONCE, aad(lot, index)).decrypt(cipher)

export function newMasterKey(): Bytes {
    return crypto.getRandomValues(new Uint8Array(32))
}

export const keyTree = (lot: Bytes, pieces: number, masterKey: Bytes): Bytes[][] =>
    buildTree(Array.from({ length: pieces }, (_, i) => pieceKey(lot, i, masterKey)))

/** `cipher_root` uses the same tree as `key_root`, over the encrypted pieces. */
export const cipherRoot = (ciphers: readonly Bytes[]): Bytes => rootOf(buildTree(ciphers))

export type Sealed = { pieceSize: number; pieces: number; keyRoot: Bytes; cipherRoot: Bytes; ciphers: Bytes[] }

export function seal(stream: Bytes, lot: Bytes, masterKey: Bytes): Sealed {
    if (lot.length !== 32) throw new Error('The lot address must be 32 bytes')
    if (masterKey.length !== 32) throw new Error('The master key must be 32 bytes')
    const { pieceSize, pieces } = choosePieces(stream.length)
    const ciphers = split(stream, pieceSize).map((plain, i) =>
        encryptPiece(lot, i, pieceKey(lot, i, masterKey), plain),
    )
    return { pieceSize, pieces, keyRoot: rootOf(keyTree(lot, pieces, masterKey)), cipherRoot: cipherRoot(ciphers), ciphers }
}

/** Decrypts everything. Call `cipherRoot` first if the pieces came from somebody else. */
export function unseal(ciphers: readonly Bytes[], lot: Bytes, masterKey: Bytes): Bytes {
    return concatBytes(...ciphers.map((cipher, i) => decryptPiece(lot, i, pieceKey(lot, i, masterKey), cipher)))
}

/** The key and proof that `open_preview` wants for one drawn piece. */
export function previewProof(lot: Bytes, pieces: number, masterKey: Bytes, index: number) {
    return { index, key: pieceKey(lot, index, masterKey), proof: proofFor(keyTree(lot, pieces, masterKey), index) }
}

/** The same draw the program does. The verifier uses it to repeat the chain's work. */
export function draw(slotHash: Bytes, lot: Bytes, keyRoot: Bytes, pieces: number): number[] {
    const seed = sha256(concatBytes(DRAW_DOMAIN, slotHash, lot, keyRoot))
    let width = 1
    while (width < pieces) width *= 2
    const drawn: number[] = []
    for (let counter = 0; ; counter++) {
        const block = sha256(concatBytes(seed, u32le(counter)))
        for (let i = 0; i < block.length; i += 2) {
            const candidate = (block[i]! | (block[i + 1]! << 8)) & (width - 1)
            if (candidate >= pieces || drawn.includes(candidate)) continue
            drawn.push(candidate)
            if (drawn.length === PREVIEWS) return drawn
        }
    }
}

export const matchesKeyRoot = (lot: Bytes, pieces: number, masterKey: Bytes, root: Bytes): boolean =>
    equalBytes(rootOf(keyTree(lot, pieces, masterKey)), root)

