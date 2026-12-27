import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
    bid, claimRefund, COMPUTE, dueSteps, outcomesOf, publishAndCollect, publishKey, quoteBid, quoteSell, readLot, runWith, sellBack, send, shouldPublish, Status, tokenAccount, type LotView,
} from '@sold-to-everyone/client'
import { loadMasterKey } from '@sold-to-everyone/sealer/node'
import { folderStorage } from '@sold-to-everyone/sealer/node'
import { verifyLot } from '@sold-to-everyone/verifier'
import type { Address, Rpc, SolanaRpcApi } from '@solana/kit'
import { confirm, connect, loadWallet, lotFrom, need, optional, units, Usage, type Values } from './options.js'

type Chain = Rpc<SolanaRpcApi>

async function find(rpc: Chain, lot: Address, commitment?: 'finalized'): Promise<LotView> {
    const view = await readLot(rpc, lot, commitment)
    if (!view) throw new Usage(`There is no lot at ${lot}`)
    return view
}

async function openCurve(rpc: Chain, lot: Address) {
    const view = await find(rpc, lot)
    if (!view.curve) throw new Usage('Bidding never opened on this lot.')
    return { ...view, curve: view.curve }
}

async function holding(rpc: Chain, owner: Address, mint: Address): Promise<bigint> {
    const { value } = await rpc.getTokenAccountBalance(await tokenAccount(owner, mint), { commitment: 'confirmed' }).send().catch(() => ({ value: { amount: '0' } }))
    return BigInt(value.amount)
}

const quote = (amount: bigint, decimals: number) => (Number(amount) / 10 ** decimals).toLocaleString('en', { maximumFractionDigits: 4 })
const decimalsOf = (values: Values) => Number(optional(values, 'quote-decimals') ?? '9')

export async function showCommand(lot: string | undefined, values: Values): Promise<void> {
    const { cluster, rpc } = connect(values)
    const { lot: state, curve, stage, deadline, address } = await find(rpc, lotFrom(lot))
    const decimals = decimalsOf(values)
    console.log(`Lot ${address}\n${cluster.explorer('address', address)}\nStage: ${stage}\nReserve: ${quote(state.reserve, decimals)}`)
    if (!curve) return
    const terms = outcomesOf(curve.config)
    console.log(`Bid so far: ${quote(curve.pool.quoteReserve, decimals)}`)
    if (deadline && stage === 'sold') console.log(`The creator has until ${new Date(Number(deadline) * 1000).toISOString()}`)
    console.log(`Of every 100 bid: ${terms.raisePercent} go to the creator. If every bidder sold at once after the hammer, they would get back about ${terms.recoverAfterHammer.toFixed(0)}.`)
}

export async function bidCommand(lot: string | undefined, amount: string | undefined, values: Values): Promise<void> {
    const { cluster, rpc } = connect(values)
    const bidder = await loadWallet(need(values, 'wallet'))
    const { lot: state, curve } = await openCurve(rpc, lotFrom(lot))
    const terms = outcomesOf(curve.config)
    console.log(`Until the hammer falls you can sell back at the current price, minus ${terms.bidFeePercent}%.
After it falls, ${terms.raisePercent}% goes to the creator. If every bidder sold at once, they would get back about ${terms.recoverAfterHammer.toFixed(0)} of every 100.
You are not buying a copy. You are making sure everyone gets one.`)
    const size = units(amount ?? '', decimalsOf(values))
    const { spent, minimumTokens } = quoteBid(rpc, curve, size)
    if (spent < size) console.log(`The lot only needs ${quote(spent, decimalsOf(values))} more, so that is all it will take.`)
    await confirm(`Bid ${amount}?`, values)
    const instructions = await bid(rpc, { pool: state.pool, bidder, amount: size, minimumTokens })
    console.log(cluster.explorer('tx', await send(rpc, instructions, bidder, COMPUTE.bid)))
}

export async function sellCommand(lot: string | undefined, values: Values): Promise<void> {
    const { cluster, rpc } = connect(values)
    const bidder = await loadWallet(need(values, 'wallet'))
    const { lot: state, curve, stage } = await openCurve(rpc, lotFrom(lot))
    if (stage !== 'bidding') throw new Usage('The hammer has fallen, so the curve is closed. Tokens can be sold in the trading pool, or claimed as refunds if the lot defaults.')
    const tokens = await holding(rpc, bidder.address, state.baseMint)
    if (tokens === 0n) throw new Usage('This wallet holds nothing of this lot.')
    const { back, minimumBack } = quoteSell(rpc, curve, tokens)
    await confirm(`Sell back for about ${quote(back, decimalsOf(values))}?`, values)
    const instructions = await sellBack(rpc, { pool: state.pool, bidder, tokens, minimumQuote: minimumBack })
    console.log(cluster.explorer('tx', await send(rpc, instructions, bidder, COMPUTE.bid)))
}

export async function refundCommand(lot: string | undefined, values: Values): Promise<void> {
    const { cluster, rpc } = connect(values)
    const holder = await loadWallet(need(values, 'wallet'))
    const { address, lot: state } = await openCurve(rpc, lotFrom(lot))
    if (state.status !== Status.Defaulted) throw new Usage('This lot is not paying refunds.')
    const tokens = await holding(rpc, holder.address, state.baseMint)
    if (tokens === 0n) throw new Usage('This wallet holds nothing of this lot.')
    console.log(cluster.explorer('tx', await send(rpc, await claimRefund(address, state, holder, tokens), holder, COMPUTE.refund)))
}

export async function publishCommand(lot: string | undefined, values: Values): Promise<void> {
    const { cluster, rpc } = connect(values)
    const payer = await loadWallet(need(values, 'wallet'))
    const masterKey = loadMasterKey(need(values, 'key-file'), lot)
    const view = await find(rpc, lotFrom(lot), 'finalized')
    const { ok, reason } = shouldPublish(view, BigInt(Math.floor(Date.now() / 1000)))
    console.log(reason)
    if (!ok && values['give-it-away'] !== true) throw new Usage('Stopped. Add --give-it-away if you want to publish the key anyway.')
    await confirm('Once the key is public it stays public.', values)
    const signature = ok
        ? await send(rpc, await publishAndCollect(view.address, view.lot, payer, masterKey), payer, COMPUTE.publishAndCollect)
        : await send(rpc, publishKey(view.address, masterKey), payer, COMPUTE.publishAndCollect)
    console.log(`Sold to everyone.\n${cluster.explorer('tx', signature)}`)
}

/**
 * Watches a lot and publishes its key when the hammer falls. It runs on the creator's own
 * computer, so the key goes nowhere before that moment.
 */
export async function waitCommand(lot: string | undefined, values: Values): Promise<void> {
    const { cluster, rpc } = connect(values)
    const payer = await loadWallet(need(values, 'wallet'))
    const masterKey = loadMasterKey(need(values, 'key-file'), lot)
    const address = lotFrom(lot)
    await find(rpc, address)
    await confirm('When the hammer falls this publishes the key without asking again. That cannot be undone.', values)
    let said = ''
    for (;;) {
        // One bad answer from the RPC must not end a watch that may last for days.
        const view = await readLot(rpc, address, 'finalized').catch((error: unknown) => void console.error(`RPC: ${String(error)}`))
        if (view) {
            const { ok, reason } = shouldPublish(view, BigInt(Math.floor(Date.now() / 1000)))
            if (ok) {
                try {
                    const signature = await send(rpc, await publishAndCollect(address, view.lot, payer, masterKey), payer, COMPUTE.publishAndCollect)
                    console.log(`Sold to everyone.\n${cluster.explorer('tx', signature)}`)
                    return await crankCommand(lot, values)
                } catch (error) {
                    console.error(`Could not publish yet, trying again: ${String(error)}`)
                }
            } else if (view.stage === 'sold' || view.stage === 'free' || view.stage === 'defaulted' || view.stage === 'void') {
                throw new Usage(reason)
            }
            const now = view.curve ? `${quote(view.curve.pool.quoteReserve, decimalsOf(values))} of ${quote(view.lot.reserve, decimalsOf(values))}` : view.stage
            if (now !== said) console.log(`${new Date().toISOString()} ${now}`)
            said = now
        }
        await new Promise((resolve) => setTimeout(resolve, 5000))
    }
}

export async function crankCommand(lot: string | undefined, values: Values): Promise<void> {
    const { cluster, rpc } = connect(values)
    const payer = await loadWallet(need(values, 'wallet'))
    const address = lotFrom(lot)
    const run = runWith(rpc, payer, ({ name }, signature) => console.log(`${name}: ${cluster.explorer('tx', signature)}`))
    const steps = await dueSteps(rpc, await find(rpc, address), payer, { poolFees: values['pool-fees'] === true })
    if (steps.length === 0) console.log('Nothing to do.')
    for (const step of steps) await run(step)
}

export async function verifyCommand(lot: string | undefined, values: Values): Promise<void> {
    const { rpc } = connect(values)
    const folder = optional(values, 'storage-folder')
    const report = await verifyLot({
        rpc, lot: lotFrom(lot),
        ...(folder && { fetchUri: folderStorage(folder).fetchUri }),
        ...(optional(values, 'manifest') && { manifestUri: optional(values, 'manifest')! }),
        onCheck: ({ ok, title, detail }) => console.log(`${ok === null ? ' -  ' : ok ? ' ok ' : 'FAIL'}  ${title}. ${detail}`),
    })
    const out = optional(values, 'out')
    if (out && report.ok && report.files) {
        for (const { path, data } of report.files) {
            const target = resolve(out, path)
            if (existsSync(target)) throw new Usage(`${target} already exists. Pick an empty folder.`)
            mkdirSync(dirname(target), { recursive: true })
            writeFileSync(target, data)
        }
        console.log(`Your copy is in ${join(resolve(out))}`)
    }
    if (!report.ok) process.exitCode = 1
}
