/**
 * Takes one lot through its whole life with real transactions, and writes down every link.
 *
 *   node scripts/rehearsal.ts --cluster devnet --ending sale --bank <keypair.json> --state <private folder> --work <folder>
 *
 * `--ending default` stops after the hammer and has to be run again once the hour of grace is
 * over. Every finished step is saved, so running it again always carries on where it stopped.
 * Steps that must fail are sent anyway, so that the refusal itself is on the chain.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { CpAmm } from '@meteora-ag/cp-amm-sdk'
import {
    deriveDbcTokenVaultAddress, DYNAMIC_BONDING_CURVE_ERROR__MIGRATION_FEE_HAS_BEEN_WITHDRAW, DYNAMIC_BONDING_CURVE_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION,
    DYNAMIC_BONDING_CURVE_ERROR__UNAUTHORIZED, DYNAMIC_BONDING_CURVE_PROGRAM_ID, getClaimCreatorTradingFeeInstruction, getWithdrawMigrationFeeInstruction,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as s2e from '@sold-to-everyone/client'
import { createTestMoney, TEST_MONEY_DECIMALS } from '@sold-to-everyone/client'
import { bytesToHex, encodeManifest, hashManifest, hexToBytes, pack, newMasterKey, previewProof, seal, uploadPieces } from '@sold-to-everyone/sealer'
import { folderStorage, loadMasterKey, readFolder, saveMasterKey } from '@sold-to-everyone/sealer/node'
import { verifyLot } from '@sold-to-everyone/verifier'
import { getCreateAssociatedTokenIdempotentInstruction, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import { getAddressEncoder, type Address, type Instruction, type KeyPairSigner, type Signature } from '@solana/kit'
import { connect, giveTo, loadWallet, walletAt } from './lib.ts'

const { values } = parseArgs({
    options: {
        cluster: { type: 'string', default: 'localnet' }, ending: { type: 'string', default: 'sale' },
        bank: { type: 'string' }, state: { type: 'string' }, work: { type: 'string' }, reserve: { type: 'string', default: '10' },
        storage: { type: 'string', default: 'folder' },
    },
})
if (!values.bank || !values.state || !values.work) throw new Error('Needs --bank, --state and --work')
if (values.ending !== 'sale' && values.ending !== 'default') throw new Error('--ending is sale or default')
const { cluster, rpc } = connect(values.cluster)
// A local validator needs 32 slots to finalize, and nothing there can be rolled back anyway.
const commitment = cluster.name === 'localnet' ? 'confirmed' : 'finalized'
const folder = join(values.state, `${cluster.name}-${values.ending}`)
mkdirSync(folder, { recursive: true, mode: 0o700 })

type Entry = { step: string; signature: Signature; link: string; refused?: string }
type Journal = { cluster: string; ending: string; lot?: string; mint?: string; pool?: string; notes: Record<string, string>; entries: Entry[] }
const journalPath = join(folder, 'journal.json')
const journal: Journal = existsSync(journalPath)
    ? JSON.parse(readFileSync(journalPath, 'utf8'))
    : { cluster: cluster.name, ending: values.ending, notes: {}, entries: [] }
const save = () => writeFileSync(journalPath, `${JSON.stringify(journal, null, 2)}\n`)
const isDone = (step: string) => journal.entries.some((entry) => entry.step === step)
const record = (step: string, signature: Signature, refused?: string) => {
    journal.entries.push({ step, signature, link: cluster.explorer('tx', signature), ...(refused && { refused }) })
    save()
    console.log(`${refused ? 'refused' : 'ok     '}  ${step}${refused ? `  (${refused})` : ''}  ${signature}`)
}
const note = (name: string, value: string) => {
    journal.notes[name] = value
    save()
    console.log(`         ${name}: ${value}`)
}

type Send = { instructions: Instruction[]; payer: KeyPairSigner; units: number }
async function step(name: string, make: () => Promise<Send>): Promise<void> {
    if (isDone(name)) return
    const { instructions, payer, units } = await make()
    record(name, await s2e.send(rpc, instructions, payer, units, commitment))
}

/** Sends something that has to fail, and checks that it failed for the right reason. */
async function refusal(name: string, code: number, make: () => Promise<Send>): Promise<void> {
    if (isDone(name)) return
    const { instructions, payer, units } = await make()
    try {
        await s2e.deliver(rpc, await s2e.build(rpc, instructions, payer, units), commitment)
    } catch (error) {
        if (!(error instanceof s2e.Refused) || !error.signature) throw error
        if (error.code !== code) throw new Error(`${name}: expected error ${code}, got ${error.code}`)
        return record(name, error.signature, `error ${code}`)
    }
    throw new Error(`${name}: this should have been refused, and it was not`)
}

const balance = async (owner: Address, mint: Address): Promise<bigint> => {
    const { value } = await rpc.getMultipleAccounts([await s2e.tokenAccount(owner, mint)], { encoding: 'base64', commitment: 'confirmed' }).send()
    const data = value[0] && Buffer.from(value[0].data[0], 'base64')
    return data ? data.readBigUInt64LE(64) : 0n
}
const show = (amount: bigint) => (Number(amount) / 10 ** TEST_MONEY_DECIMALS).toFixed(4)

// Wallets and test money.
const bank = await loadWallet(values.bank)
const [creator, alice, bob, stranger] = await Promise.all(['creator', 'alice', 'bob', 'stranger'].map((name) => walletAt(join(folder, `${name}.json`)))) as [KeyPairSigner, KeyPairSigner, KeyPairSigner, KeyPairSigner]
const mint = await walletAt(join(values.state, `${cluster.name}-test-money.json`))
journal.mint = mint.address
const { value: mintAccount } = await rpc.getAccountInfo(mint.address, { encoding: 'base64' }).send()
if (!mintAccount) {
    await step('create test money', async () => ({ instructions: await createTestMoney(rpc, bank, mint), payer: bank, units: 80_000 }))
}
const reserve = BigInt(values.reserve) * 10n ** BigInt(TEST_MONEY_DECIMALS)
// A local validator still charges the old, higher rent.
const sol = (lamports: bigint) => (cluster.name === 'localnet' ? lamports * 3n : lamports)
await step('fund the wallets', async () => ({
    instructions: [
        ...(await giveTo(creator.address, bank, mint.address, sol(32_000_000n), 0n)),
        ...(await giveTo(alice.address, bank, mint.address, sol(5_000_000n), reserve * 2n)),
        ...(await giveTo(bob.address, bank, mint.address, sol(5_000_000n), reserve * 2n)),
        ...(await giveTo(stranger.address, bank, mint.address, sol(20_000_000n), 0n)),
    ],
    payer: bank, units: 80_000,
}))

// Seal.
const lotId = 1n
const lot = await s2e.lotAddress(creator.address, lotId)
journal.lot = lot
const lotBytes = new Uint8Array(getAddressEncoder().encode(lot))
const keyFile = join(folder, 'master-key.json')
if (!existsSync(keyFile)) saveMasterKey(keyFile, lot, newMasterKey())
const masterKey = loadMasterKey(keyFile, lot)
const local = folderStorage(join(folder, 'storage'))
const sealPath = join(folder, 'seal.json')
if (!existsSync(sealPath)) {
    const { stream, entries } = pack(readFolder(values.work))
    const sealed = seal(stream, lotBytes, masterKey)
    const storage = values.storage === 'turbo-sandbox'
        ? (await import('@sold-to-everyone/sealer/turbo')).turboStorage({
              solanaSecretKeyBase58: (await import('@solana/kit')).getBase58Decoder().decode(Uint8Array.from(JSON.parse(readFileSync(join(folder, 'creator.json'), 'utf8')))),
              network: 'sandbox',
          })
        : local
    const manifest = encodeManifest({
        format: 's2e/1', lot, title: 'Rehearsal', author: 'Public domain', description: 'A rehearsal. The money is test money.', license: 'Public domain', facts: {},
        files: entries.map(({ path, size }) => ({ path, size })), streamBytes: stream.length, pieces: sealed.pieces, pieceSize: sealed.pieceSize,
        keyRoot: bytesToHex(sealed.keyRoot), cipherRoot: bytesToHex(sealed.cipherRoot), parts: await uploadPieces(storage, sealed.ciphers), name: 'Rehearsal lot', symbol: 'LOT',
    })
    writeFileSync(sealPath, JSON.stringify({
        uri: await storage.put(manifest, 'application/json'), manifestHash: hashManifest(manifest), keyRoot: bytesToHex(sealed.keyRoot), cipherRoot: bytesToHex(sealed.cipherRoot),
        pieces: sealed.pieces, pieceSize: sealed.pieceSize,
    }))
}
const sealed = JSON.parse(readFileSync(sealPath, 'utf8')) as { uri: string; manifestHash: string; keyRoot: string; cipherRoot: string; pieces: number; pieceSize: number }

// Open.
if (!isDone('open bidding')) {
    let previews = 0
    await s2e.openLot({
        rpc, creator, payer: creator,
        run: s2e.runWith(rpc, creator, ({ name }, signature) => record(name === 'open previews' ? `open previews, part ${++previews}` : name, signature), commitment),
        args: {
            lotId, payout: creator.address, manifestHash: hexToBytes(sealed.manifestHash), keyRoot: hexToBytes(sealed.keyRoot), cipherRoot: hexToBytes(sealed.cipherRoot),
            pieces: sealed.pieces, pieceSize: sealed.pieceSize, quoteMint: mint.address, reserve, raisePercent: s2e.RAISE_PERCENT, graceSeconds: 3600,
        },
        previewFor: (index) => previewProof(lotBytes, sealed.pieces, masterKey, index),
        terms: s2e.houseTerms(Number(values.reserve)), name: 'Rehearsal lot', symbol: 'LOT', uri: sealed.uri,
    })
}
const look = async () => (await s2e.readLot(rpc, lot, commitment))!
const { lot: state } = await look()
journal.pool = state.pool
save()

/**
 * The creator asks Meteora directly, with their own wallet. For the raise Meteora answers 6022, which
 * can also mean "not finished", so this is only sent once the curve is complete.
 */
const directClaim = async (what: 'raise' | 'fees'): Promise<Send> => {
    const curve = await s2e.curveAccounts(state)
    const tokenQuoteAccount = await s2e.tokenAccount(creator.address, mint.address)
    const baseAccount = await s2e.tokenAccount(creator.address, state.baseMint)
    const shared = { poolAuthority: curve.poolAuthority, quoteVault: curve.quoteVault, quoteMint: mint.address, tokenQuoteProgram: TOKEN_PROGRAM_ADDRESS, eventAuthority: curve.eventAuthority, program: DYNAMIC_BONDING_CURVE_PROGRAM_ID }
    return {
        payer: creator, units: 100_000,
        instructions: [
            getCreateAssociatedTokenIdempotentInstruction({ payer: creator, owner: creator.address, mint: mint.address, ata: tokenQuoteAccount }),
            ...(what === 'raise'
                ? [getWithdrawMigrationFeeInstruction({ ...shared, config: state.config, virtualPool: state.pool, tokenQuoteAccount, sender: creator, flag: 1 })]
                : [
                      getCreateAssociatedTokenIdempotentInstruction({ payer: creator, owner: creator.address, mint: state.baseMint, ata: baseAccount }),
                      getClaimCreatorTradingFeeInstruction({
                          ...shared, pool: state.pool, creator, tokenAAccount: baseAccount, tokenBAccount: tokenQuoteAccount, baseMint: state.baseMint,
                          baseVault: await deriveDbcTokenVaultAddress(state.pool, state.baseMint), tokenBaseProgram: TOKEN_PROGRAM_ADDRESS, maxBaseAmount: 0n, maxQuoteAmount: 2n ** 64n - 1n,
                      }),
                  ]),
        ],
    }
}
const collect = async (payer: KeyPairSigner): Promise<Send> => ({ instructions: await s2e.collectRaise(lot, state, payer), payer, units: s2e.COMPUTE.collect })
const bidOf = async (bidder: KeyPairSigner, amount: bigint): Promise<Send> => ({
    instructions: await s2e.bid(rpc, { pool: state.pool, bidder, amount, minimumTokens: 0n }), payer: bidder, units: s2e.COMPUTE.bid,
})

// Bid.
await step('Alice bids 40 percent of the reserve', () => bidOf(alice, (reserve * 4n) / 10n))
if (!isDone('Alice changes their mind and sells back')) {
    const before = await balance(alice.address, mint.address)
    await step('Alice changes their mind and sells back', async () => ({
        instructions: await s2e.sellBack(rpc, { pool: state.pool, bidder: alice, tokens: await balance(alice.address, state.baseMint), minimumQuote: 0n }), payer: alice, units: s2e.COMPUTE.bid,
    }))
    note('Alice got back', `${show((await balance(alice.address, mint.address)) - before)} of ${show((reserve * 4n) / 10n)}`)
}
await step('Alice bids 60 percent', () => bidOf(alice, (reserve * 6n) / 10n))
await step('Bob bids too much, and only what is needed is spent', () => bidOf(bob, reserve))
await refusal('Payout before the key is public', s2e.SOLD_TO_EVERYONE_ERROR__KEY_NOT_PUBLISHED, () => collect(creator))
await refusal('The creator asks Meteora for the raise directly', DYNAMIC_BONDING_CURVE_ERROR__NOT_PERMIT_TO_DO_THIS_ACTION, () => directClaim('raise'))
await refusal('The creator asks Meteora for the bid fees directly', DYNAMIC_BONDING_CURVE_ERROR__UNAUTHORIZED, () => directClaim('fees'))

if (values.ending === 'sale') {
    const before = await balance(creator.address, mint.address)
    await step('Key published and creator paid, in one transaction', async () => ({
        instructions: await s2e.publishAndCollect(lot, state, creator, masterKey), payer: creator, units: s2e.COMPUTE.publishAndCollect,
    }))
    if (!journal.notes['The creator was paid']) note('The creator was paid', show((await balance(creator.address, mint.address)) - before))
    await refusal('The raise a second time', DYNAMIC_BONDING_CURVE_ERROR__MIGRATION_FEE_HAS_BEEN_WITHDRAW, () => collect(creator))
    await refusal('The creator asks Meteora for the bid fees directly, after the sale', DYNAMIC_BONDING_CURVE_ERROR__UNAUTHORIZED, () => directClaim('fees'))
    await step('A stranger collects the bid fees for the creator', async () => ({ instructions: await s2e.collectBidFees(lot, state, stranger), payer: stranger, units: s2e.COMPUTE.collect }))
}
await step('A stranger migrates the pool', async () => ({ instructions: (await s2e.migrate(rpc, state.pool, stranger)).instructions, payer: stranger, units: s2e.COMPUTE.migrate }))

if (values.ending === 'sale') {
    await step('Alice sells in the pool after the sale', async () => {
        const cpAmm = new CpAmm(rpc as never)
        const pool = await s2e.dammPoolAddress(state)
        const poolState = await cpAmm.fetchPoolState(pool)
        const { instructions } = await cpAmm.swap({
            payer: alice, pool, poolState, inputTokenMint: state.baseMint, outputTokenMint: mint.address,
            amountIn: await balance(alice.address, state.baseMint), minimumAmountOut: 1n,
            tokenAMint: state.baseMint, tokenBMint: mint.address, tokenAVault: poolState.tokenAVault, tokenBVault: poolState.tokenBVault,
            tokenAProgram: TOKEN_PROGRAM_ADDRESS, tokenBProgram: TOKEN_PROGRAM_ADDRESS, referralTokenAccount: null,
        } as never)
        return { instructions, payer: alice, units: 120_000 }
    })
    await step('A stranger collects the pool fees for the creator', async () => {
        const position = await s2e.findPosition(rpc, lot, state)
        if (!position) throw new Error('No position found')
        return { instructions: await s2e.collectPoolFees(lot, state, stranger, position), payer: stranger, units: s2e.COMPUTE.collect }
    })
} else {
    const { deadline } = await look()
    if (!isDone('Anyone declares the default')) {
        await refusal('Default before the hour is over', s2e.SOLD_TO_EVERYONE_ERROR__GRACE_NOT_OVER, async () => ({
            instructions: await s2e.declareDefault(lot, state, stranger), payer: stranger, units: s2e.COMPUTE.declareDefault,
        }))
        const left = Number(deadline!) + 5 - Math.floor(Date.now() / 1000)
        if (left > 0) {
            console.log(`\nThe creator has ${Math.ceil(left / 60)} minutes left. Run this again after ${new Date((Number(deadline!) + 5) * 1000).toISOString()}.`)
            process.exit(0)
        }
    }
    await step('Anyone declares the default', async () => ({ instructions: await s2e.declareDefault(lot, state, stranger), payer: stranger, units: s2e.COMPUTE.declareDefault }))
    for (const [name, holder] of [['Alice', alice], ['Bob', bob]] as const) {
        if (isDone(`${name} is refunded`)) continue
        const before = await balance(holder.address, mint.address)
        await step(`${name} is refunded`, async () => ({
            instructions: await s2e.claimRefund(lot, (await look()).lot, holder, await balance(holder.address, state.baseMint)), payer: holder, units: s2e.COMPUTE.refund,
        }))
        note(`${name} got back`, show((await balance(holder.address, mint.address)) - before))
    }
    await step('The creator publishes too late', async () => ({ instructions: s2e.publishKey(lot, masterKey), payer: creator, units: s2e.COMPUTE.publishAndCollect }))
    await refusal('And is paid nothing', s2e.SOLD_TO_EVERYONE_ERROR__LOT_DEFAULTED, () => collect(creator))
}

const report = await verifyLot({ rpc, lot, fetchUri: local.fetchUri })
for (const { ok, title, detail } of report.checks) console.log(`${ok === null ? ' - ' : ok ? 'ok ' : 'BAD'}  ${title}. ${detail}`)
if (!report.ok || !report.files) process.exit(1)
note('Verified by a stranger', `${report.files.length} file(s), byte for byte`)
