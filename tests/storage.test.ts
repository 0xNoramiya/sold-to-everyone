import { afterEach, expect, test, vi } from 'vitest'
import { fetchHttp, GATEWAYS } from '@sold-to-everyone/sealer'

const right = new Uint8Array([1, 2, 3])
const fits = (bytes: Uint8Array) => bytes.length === 3
type Reply = { after: number; status: number; body: Uint8Array } | 'dead'

/** Each gateway behaves as told. Returns the ones that were asked, in order. */
function gateways(...replies: Reply[]): string[] {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string, { signal }: { signal: AbortSignal }) => {
        const index = GATEWAYS.findIndex((gateway) => url.startsWith(gateway))
        asked.push(GATEWAYS[index]!)
        const reply = replies[index] ?? 'dead'
        if (reply === 'dead') throw new TypeError('fetch failed')
        await new Promise((resolve, reject) => {
            const timer = setTimeout(resolve, reply.after)
            signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason as Error) })
        })
        return new Response(reply.body as BodyInit, { status: reply.status })
    })
    return asked
}
afterEach(() => vi.unstubAllGlobals())

test('one good gateway is enough, and the others are left alone', async () => {
    const asked = gateways({ after: 5, status: 200, body: right })
    expect(await fetchHttp('ar://x', fits)).toEqual(right)
    expect(asked).toEqual([GATEWAYS[0]])
})

test('a gateway that fails or serves junk is skipped at once', async () => {
    gateways({ after: 5, status: 404, body: right }, { after: 5, status: 200, body: new Uint8Array(9) }, 'dead', { after: 5, status: 200, body: right })
    const started = Date.now()
    expect(await fetchHttp('ar://x', fits)).toEqual(right)
    expect(Date.now() - started).toBeLessThan(1_000)
})

test('a gateway that hangs is overtaken', async () => {
    gateways({ after: 60_000, status: 200, body: right }, { after: 5, status: 200, body: right })
    const started = Date.now()
    expect(await fetchHttp('ar://x', fits)).toEqual(right)
    expect(Date.now() - started).toBeLessThan(3_000)
})

test('when every gateway serves junk it says so and gives nothing back', async () => {
    const junk = { after: 5, status: 200, body: new Uint8Array(9) }
    gateways(junk, junk, junk, junk)
    await expect(fetchHttp('ar://x', fits)).rejects.toThrow('something else than what was committed')
})
