import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'
import { dataItem, turboStorage, uploadSigner } from '@sold-to-everyone/sealer'

/** The reader that Turbo itself uses, reached through its SDK. */
type Item = { id: string; rawData: Buffer; tags: { name: string; value: string }[]; isValid(): Promise<boolean> }
const { DataItem } = createRequire(createRequire(import.meta.url).resolve('@ardrive/turbo-sdk'))('@dha-team/arbundles') as { DataItem: new (bytes: Buffer) => Item }

const signer = async () => uploadSigner((await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair)
const bytes = (length: number) => crypto.getRandomValues(new Uint8Array(length))
afterEach(() => vi.unstubAllGlobals())

test.each([1, 1_040, 60_000])('the official reader accepts an item of %i bytes', async (length) => {
    const data = bytes(length)
    // One tag is longer than 63 bytes, where the length starts to need a second byte.
    const tags = [{ name: 'Content-Type', value: 'application/json' }, { name: 'Note', value: 'x'.repeat(200) }]
    const made = await dataItem(data, tags, await signer())
    const item = new DataItem(Buffer.from(made.bytes))
    expect(await item.isValid()).toBe(true)
    expect(item.id).toBe(made.id)
    expect(item.tags).toEqual(tags)
    expect(new Uint8Array(item.rawData)).toEqual(data)
})

test('the official reader refuses it after one changed byte', async () => {
    const made = await dataItem(bytes(100), [], await signer())
    made.bytes[made.bytes.length - 1]! ^= 1
    expect(await new DataItem(Buffer.from(made.bytes)).isValid()).toBe(false)
})

test('a busy service is asked again with the same item, a refusal is final', async () => {
    const waits: number[] = []
    vi.stubGlobal('setTimeout', (then: () => void, ms: number) => { waits.push(ms); return setImmediate(then) })
    const sent: Uint8Array[] = []
    const statuses = [503, 429, 200, 402]
    vi.stubGlobal('fetch', async (_: string, { body }: { body: Uint8Array }) => { sent.push(body); return new Response('no', { status: statuses.shift()! }) })
    const storage = turboStorage({ signer: await signer(), network: 'sandbox' })
    expect(await storage.put(bytes(10), 'text/plain')).toMatch(/^ar:\/\/[\w-]{43}$/)
    expect(sent).toHaveLength(3)
    expect(waits).toEqual([2_000, 4_000])
    expect(sent[2]).toEqual(sent[0])
    await expect(storage.put(bytes(10), 'text/plain')).rejects.toThrow('Storage refused the upload: 402')
    expect(statuses).toHaveLength(0)
})
