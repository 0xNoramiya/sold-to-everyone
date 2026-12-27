/** Busy RPCs, and transactions that land at the last moment. No chain needed. */
import { build, deliver, patient, Refused } from '@sold-to-everyone/client'
import { createDefaultRpcTransport, generateKeyPairSigner, type Rpc, type RpcTransport, type SolanaRpcApi } from '@solana/kit'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

const ask = (transport: RpcTransport, method: string) => transport({ payload: { jsonrpc: '2.0', id: 1, method, params: [] } })

/** Answers each request with the next status, through Kit's own transport, so the errors are real ones. */
function server(...statuses: number[]) {
    const at: number[] = []
    vi.stubGlobal('fetch', async () => {
        const status = statuses[at.length] ?? 200
        at.push(Date.now())
        return new Response('{"jsonrpc":"2.0","id":1,"result":"yes"}', { status, headers: status === 429 ? { 'retry-after': '7' } : {} })
    })
    return { at, transport: createDefaultRpcTransport({ url: 'http://rpc.test' }) }
}

describe('a busy RPC', () => {
    test('is asked again after exactly the time it names', async () => {
        const { at, transport } = server(429, 429)
        const start = Date.now()
        const answer = ask(patient(transport), 'getSlot')
        await vi.runAllTimersAsync()
        expect(await answer).toMatchObject({ result: 'yes' })
        expect(at.map((time) => time - start)).toEqual([0, 7_000, 14_000])
    })

    test('is left alone after four tries', async () => {
        const { at, transport } = server(429, 429, 429, 429, 429)
        const answer = ask(patient(transport), 'getSlot').catch((error: Error) => error.message)
        await vi.runAllTimersAsync()
        expect(await answer).toContain('429')
        expect(at).toHaveLength(4)
    })

    test('is not asked again about a mistake of ours', async () => {
        const { at, transport } = server(400)
        const answer = ask(patient(transport), 'getSlot').catch((error: Error) => error.message)
        await vi.runAllTimersAsync()
        expect(await answer).toContain('400')
        expect(at).toHaveLength(1)
    })

    test('never gets more than its limit in any ten seconds', async () => {
        const at: number[] = []
        const transport = patient((async () => { at.push(Date.now()) }) as unknown as RpcTransport, { getTransaction: 8 })
        const all = Promise.all(Array.from({ length: 50 }, () => ask(transport, 'getTransaction')))
        await vi.runAllTimersAsync()
        await all
        expect(at).toHaveLength(50)
        for (const from of at) expect(at.filter((time) => time >= from && time < from + 10_000).length).toBeLessThanOrEqual(8)
        expect(at.at(-1)! - at[0]!).toBe(60_000)
    })
})

describe('delivery', () => {
    type Status = { err: unknown; confirmationStatus: string } | null
    async function deliverTo(statuses: Status[], height = 1_000n) {
        let looks = 0
        const calls = { sendTransaction: 0 }
        const answer = <T>(value: () => T) => ({ send: async () => value() })
        const rpc = {
            getLatestBlockhash: () => answer(() => ({ value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 500n } })),
            sendTransaction: () => answer(() => calls.sendTransaction++),
            getSignatureStatuses: () => answer(() => ({ value: [statuses[Math.min(looks++, statuses.length - 1)]] })),
            getBlockHeight: () => answer(() => height),
        } as unknown as Rpc<SolanaRpcApi>
        const result = deliver(rpc, await build(rpc, [], await generateKeyPairSigner(), 1_000)).then((signature) => ({ signature }), (error: Error) => ({ error }))
        await vi.runAllTimersAsync()
        return { ...(await result), calls } as { signature?: string; error?: Error; calls: typeof calls }
    }
    const landed = { err: null, confirmationStatus: 'finalized' }

    test('counts a transaction that landed between the last look and the clock', async () => {
        const { signature, error } = await deliverTo([null, null, null, null, landed])
        expect(error).toBeUndefined()
        expect(signature).toBeTruthy()
    })

    test('says that nothing was spent only when its time is over', async () => {
        expect((await deliverTo([null])).error?.message).toContain('Nothing was spent')
        expect((await deliverTo([null, null, null, null, null, null, null, landed], 400n)).signature).toBeTruthy()
    })

    test('stops sending once the chain has it, and reports a failure with its code', async () => {
        const waiting = { err: null, confirmationStatus: 'confirmed' }
        expect((await deliverTo([waiting, waiting, waiting, waiting, waiting, landed])).calls.sendTransaction).toBe(1)
        const { error } = await deliverTo([{ err: { InstructionError: [1, { Custom: 7043 }] }, confirmationStatus: 'confirmed' }])
        expect(error).toBeInstanceOf(Refused)
        expect((error as Refused).code).toBe(7043)
    })
})
