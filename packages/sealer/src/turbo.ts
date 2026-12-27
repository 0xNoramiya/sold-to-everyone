/**
 * Stores bytes on Arweave through ArDrive Turbo. Items up to 105 KiB are free.
 *
 * An Arweave data item (ANS-104) is a signature, a public key, some tags and the bytes. Making
 * one takes a page of code, so this does not need Turbo's SDK, which is large in a browser.
 * `tests/turbo.test.ts` checks the result against the SDK's own reader.
 */
import { sha256, sha384 } from '@noble/hashes/sha2.js'
import { concatBytes, u16le, u64le, utf8ToBytes, type Bytes } from './bytes.js'
import { MAX_PART, type Storage } from './storage.js'

export const TURBO = {
    /** Turbo's test network. It deletes everything after about three days, so it is only for rehearsals. */
    sandbox: { name: 'Arweave test sandbox (deleted after about 3 days)', url: 'https://upload.services.ar-io.dev/v1/tx/solana' },
    /** What goes in here is public and can never be deleted. */
    permanent: { name: 'Arweave (permanent)', url: 'https://upload.ardrive.io/v1/tx/solana' },
} as const
export type TurboNetwork = keyof typeof TURBO

/** An Ed25519 key that signs uploads. It pays nothing and owns nothing but the upload. */
export type UploadSigner = { publicKey: Bytes; sign(message: Bytes): Promise<Bytes> }

export async function uploadSigner({ publicKey, privateKey }: CryptoKeyPair): Promise<UploadSigner> {
    return {
        publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', publicKey)),
        sign: async (message) => new Uint8Array(await crypto.subtle.sign('Ed25519', privateKey, message as BufferSource)),
    }
}

type Tag = { name: string; value: string }
type Chunk = Bytes | Chunk[]

const ED25519 = 2

function deepHash(chunk: Chunk): Bytes {
    if (chunk instanceof Uint8Array) return sha384(concatBytes(sha384(utf8ToBytes(`blob${chunk.length}`)), sha384(chunk)))
    return chunk.reduce<Bytes>((hash, part) => sha384(concatBytes(hash, deepHash(part))), sha384(utf8ToBytes(`list${chunk.length}`)))
}

/** Avro's variable length number. Only small positive ones are needed here. */
function avroLong(value: number): Bytes {
    const bytes: number[] = []
    for (let rest = value * 2; ; rest = Math.floor(rest / 128)) {
        if (rest < 128) return Uint8Array.from([...bytes, rest])
        bytes.push((rest % 128) | 128)
    }
}

function encodeTags(tags: readonly Tag[]): Bytes {
    if (tags.length === 0) return new Uint8Array(0)
    const strings = tags.flatMap(({ name, value }) => [name, value]).map(utf8ToBytes)
    return concatBytes(avroLong(tags.length), ...strings.flatMap((text) => [avroLong(text.length), text]), avroLong(0))
}

const base64url = (bytes: Bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

/** Signs one item. Its id is the hash of the signature, so it is known before the upload. */
export async function dataItem(data: Bytes, tags: readonly Tag[], signer: UploadSigner): Promise<{ id: string; bytes: Bytes }> {
    const [none, tagBytes] = [new Uint8Array(0), encodeTags(tags)]
    const signature = await signer.sign(deepHash([utf8ToBytes('dataitem'), utf8ToBytes('1'), utf8ToBytes(String(ED25519)), signer.publicKey, none, none, tagBytes, data]))
    const noTargetNoAnchor = Uint8Array.of(0, 0)
    return {
        id: base64url(sha256(signature)),
        bytes: concatBytes(u16le(ED25519), signature, signer.publicKey, noTargetNoAnchor, u64le(BigInt(tags.length)), u64le(BigInt(tagBytes.length)), tagBytes, data),
    }
}

const TRIES = 4

export function turboStorage({ signer, network }: { signer: UploadSigner; network: TurboNetwork }): Storage {
    const { name, url } = TURBO[network]
    return {
        name,
        async put(data, contentType) {
            if (data.length > MAX_PART) throw new Error('Too large for a free upload')
            const { id, bytes } = await dataItem(data, [{ name: 'Content-Type', value: contentType }], signer)
            for (let attempt = 1; ; attempt++) {
                const answer = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes as BodyInit }).catch(() => null)
                // 202 means the service has this exact item already.
                if (answer?.ok) return `ar://${id}`
                const busy = !answer || answer.status === 429 || answer.status >= 500
                if (!busy || attempt === TRIES) throw new Error(`Storage refused the upload${answer ? `: ${answer.status} ${(await answer.text()).slice(0, 200)}` : '. Is the network up?'}`)
                await new Promise((resolve) => setTimeout(resolve, 1_000 * 2 ** attempt))
            }
        },
    }
}
