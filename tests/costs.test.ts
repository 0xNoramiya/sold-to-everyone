import { getAddressEncoder, getProgramDerivedAddress, getU64Encoder } from '@solana/kit'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { Instruction, KeyPairSigner } from '@solana/kit'
import { Chain } from './helpers/chain.js'
import * as client from './helpers/client.js'
import { Bank, sampleWork, TestLot, TSOL } from './helpers/lot.js'

type Row = { step: string; limit: keyof typeof client.COMPUTE; bytes: number; units: number; lamports: bigint }

/**
 * Runs the most expensive version of every step: 512 pieces, and token accounts that do not exist
 * yet. Set S2E_WRITE_DOCS=1 to save the table in docs/MEASUREMENTS.md.
 */
test('every step fits in one transaction and in its compute limit', async () => {
    const chain = await Chain.start()
    const bank = await Bank.open(chain)
    const rows: Row[] = []

    const measure = async (step: string, limit: Row['limit'], payer: KeyPairSigner, instructions: Instruction[]) => {
        const before = chain.svm.getBalance(payer.address) ?? 0n
        const { bytes, units } = await chain.send(instructions, payer)
        rows.push({ step, limit, bytes, units, lamports: before - (chain.svm.getBalance(payer.address) ?? 0n) })
    }

    const big = { files: sampleWork(512 * 1024 - 200), reserve: 100 }
    const lot = await TestLot.commit(chain, bank, big)
    expect(lot.sealed.pieces).toBe(512)
    const { creator } = lot
    const { instructions: commit } = await client.createLot({
        creator, payer: creator,
        args: { ...lot.state, lotId: 999_999n },
    })
    await measure('commit', 'createLot', creator, commit)
    await lot.passDrawSlot()
    await measure('draw', 'draw', creator, client.drawPreviews(lot.address))
    const groups = client.openPreviews(lot.address, lot.previews())
    for (const [i, group] of groups.entries()) await measure(`open previews, ${i + 1} of ${groups.length}`, 'openPreviews', creator, group)
    lot.config = await (async () => {
        const before = chain.svm.getBalance(creator.address)!
        const config = await lot.createConfig()
        const { bytes, units } = lot.lastSent!
        rows.push({ step: 'create config', limit: 'createConfig', bytes, units, lamports: before - chain.svm.getBalance(creator.address)! })
        return config
    })()
    const opening = await lot.openingInstructions(lot.config)
    lot.pool = opening.pool
    lot.baseMint = opening.baseMint
    await measure('create pool and open bidding', 'openBidding', creator, opening.instructions)

    const bidder = await bank.bidder(300n * TSOL)
    const bidOf = (amount: bigint) => client.bid(chain.rpc, { pool: lot.pool, bidder, amount, minimumTokens: 0n })
    await measure('first bid', 'bid', bidder, await bidOf(5n * TSOL))
    await measure('sell back', 'bid', bidder, await client.sellBack(chain.rpc, { pool: lot.pool, bidder, tokens: await lot.tokens(bidder.address), minimumQuote: 0n }))
    await measure('last bid', 'bid', bidder, await bidOf(200n * TSOL))

    // One lot, two endings. The chain is copied by hand: the default needs its own lot.
    const late = await TestLot.open(chain, bank, { ...big, grace: 3600 })
    const holder = await late.hammer()

    const stranger = await chain.wallet()
    await measure('publish key and collect raise', 'publishAndCollect', stranger, await client.publishAndCollect(lot.address, lot.state, stranger, lot.masterKey))
    await measure('collect bidding fees', 'collect', stranger, await client.collectBidFees(lot.address, lot.state, stranger))
    await measure('migrate', 'migrate', stranger, (await client.migrate(chain.rpc, lot.pool, stranger)).instructions)
    const [position] = await lot.positions()
    await measure('collect pool fees', 'collect', stranger, await client.collectPoolFees(lot.address, lot.state, stranger, position!))

    chain.wait(3601n)
    await measure('declare default', 'declareDefault', stranger, await client.declareDefault(late.address, late.state, stranger))
    await measure('claim refund', 'refund', holder, await client.claimRefund(late.address, late.state, holder, await late.tokens(holder.address)))

    console.log(rows.map(({ step, units, bytes, lamports }) => `${step.padEnd(32)} ${String(units).padStart(7)} CU ${bytes} B ${Number(lamports) / 1e9} SOL`).join('\n'))

    for (const { step, limit, bytes, units } of rows) {
        expect(bytes, step).toBeLessThanOrEqual(1232)
        // Finding a program address costs 1,500 a try, and the number of tries is random. Leave room for twenty more.
        expect(units + 20 * 1_500, `${step} used ${units}, limit ${client.COMPUTE[limit]}`).toBeLessThanOrEqual(client.COMPUTE[limit])
        expect(units * 2 + 60_000, `${step} asks for far more than it uses`).toBeGreaterThan(client.COMPUTE[limit])
    }

    if (process.env.S2E_WRITE_DOCS) {
        const line = ({ step, limit, bytes, units, lamports }: Row) =>
            `| ${step} | ${bytes} | ${units.toLocaleString('en')} | ${client.COMPUTE[limit].toLocaleString('en')} | ${(Number(lamports) / 1e9).toFixed(6)} |`
        mkdirSync('docs', { recursive: true })
        // Everything after the table was written by a person.
        const old = existsSync('docs/MEASUREMENTS.md') ? readFileSync('docs/MEASUREMENTS.md', 'utf8') : ''
        const rest = old.includes('\n## ') ? old.slice(old.indexOf('\n## ')) : ''
        writeFileSync('docs/MEASUREMENTS.md', `# Measurements

The table is written by \`tests/costs.test.ts\`. Do not edit it by hand. Run \`S2E_WRITE_DOCS=1 pnpm vitest run tests/costs.test.ts\`.

These are LiteSVM runs against ${process.env.S2E_BINARIES === 'devnet' ? 'the binaries dumped from devnet' : "the binaries in Meteora's SDK"}, with a lot of 512 pieces, the most a lot can have.
The cost is what the payer's balance went down by: rent, plus the 5,000 lamport fee for each signature. It leaves out priority fees.

| Step | Bytes, of 1,232 | Compute units | Limit we ask for | Cost in SOL |
| --- | ---: | ---: | ---: | ---: |
${rows.map(line).join('\n')}
${rest}`)
    }
})

test('a lot whose address takes many tries to find still fits', async () => {
    const chain = await Chain.start()
    const bank = await Bank.open(chain)
    const { creator, state } = await TestLot.commit(chain, bank)
    // About one lot in a thousand is this unlucky. 25,000 units were not enough for it.
    let lotId = 0n
    for (let tries = 0; tries < 11; ) {
        const seeds = ['lot', getAddressEncoder().encode(creator.address), getU64Encoder().encode(++lotId)]
        const [, bump] = await getProgramDerivedAddress({ programAddress: client.SOLD_TO_EVERYONE_PROGRAM_ADDRESS, seeds })
        tries = 256 - bump
    }
    const { instructions } = await client.createLot({ creator, payer: creator, args: { ...state, lotId } })
    const { units } = await chain.send(instructions, creator, client.COMPUTE.createLot)
    expect(units).toBeGreaterThan(25_000)
})

test('a refusal says whether a fee was paid', () => {
    expect(new client.Refused(null, []).message).toBe('The network refused this. Nothing was spent.')
    expect(new client.Refused(null, [], '5' as never).message).toBe('The network refused this. Nothing was spent except the network fee.')
})
