import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
    DEFAULT_GRACE_SECONDS, houseTerms, lotAddress, openLot, RAISE_PERCENT, readLot, runWith, type LotView,
} from '@sold-to-everyone/client'
import {
    bytesToHex, encodeManifest, equalBytes, hashManifest, hexToBytes, newMasterKey, pack, previewProof, seal, turboStorage, uploadPieces, uploadSigner, type Bytes, type Manifest, type Storage,
} from '@sold-to-everyone/sealer'
import { folderStorage, loadMasterKey, makeSliceable, readCommit, readFolder, saveMasterKey, type SourceFile } from '@sold-to-everyone/sealer/node'
import { address, getAddressEncoder, type Address, type KeyPairSigner } from '@solana/kit'
import { ask, confirm, connect, loadWallet, need, optional, units, Usage, type Values } from './options.js'

/** Everything `open` needs. It holds no secrets, so it can sit next to the work. */
type Plan = {
    lot: string
    lotId: string
    creator: string
    payout: string
    quoteMint: string
    quoteDecimals: number
    reserve: string
    graceSeconds: number
    config?: string
    manifestUri: string
    manifestHash: string
    keyRoot: string
    cipherRoot: string
    pieces: number
    pieceSize: number
    name: string
    symbol: string
    keyFile: string
}

const PLAN = 'plan.json'

async function storageFor(kind: string, folder: string, creator: KeyPairSigner): Promise<Storage> {
    if (kind === 'folder') return folderStorage(join(folder, 'storage'))
    // For rehearsals on this computer: a server that keeps what it is sent and answers with an address.
    if (/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(kind)) {
        return {
            name: kind,
            async put(bytes) {
                const answer = await fetch(kind, { method: 'POST', body: bytes as BodyInit })
                if (!answer.ok) throw new Usage(`${kind} answered ${answer.status}`)
                return ((await answer.json()) as { uri: string }).uri
            },
        }
    }
    if (kind !== 'turbo-sandbox' && kind !== 'turbo-permanent') throw new Usage(`Unknown storage: ${kind}`)
    return turboStorage({ signer: await uploadSigner(creator.keyPair), network: kind === 'turbo-sandbox' ? 'sandbox' : 'permanent' })
}

function readWork(values: Values): { files: SourceFile[]; facts: Record<string, string> } {
    const repo = optional(values, 'repo')
    if (repo) {
        return readCommit(repo, optional(values, 'commit') ?? 'HEAD')
    }
    const folder = need(values, 'work')
    if (!existsSync(folder)) throw new Usage(`${folder} does not exist`)
    const files = readFolder(folder)
    return { files: values['keep-media'] === true ? files : files.map((file) => makeSliceable(file, files.length === 1 && !existsSync(join(folder, file.path)) ? folder : join(folder, file.path))), facts: {} }
}

/** Nobody can recover a lost key, so ask for proof that a second copy exists. */
async function confirmBackup(keyFile: string, masterKey: Bytes, values: Values): Promise<void> {
    console.log(`\nThe master key is in ${keyFile}\nIf you lose it you can never be paid, and nobody can help you.`)
    if (values['skip-backup-check'] === true) return
    for (;;) {
        const copy = await ask('Copy that file somewhere else now, then give the path of the copy:')
        if (resolve(copy) === resolve(keyFile)) console.log('That is the original. The point is to have two.')
        else if (!existsSync(copy)) console.log('There is no file there.')
        else if (equalBytes(loadMasterKey(copy), masterKey)) return console.log('Good. Both copies hold the same key.')
        else console.log('That file holds a different key.')
    }
}

export async function sealCommand(values: Values): Promise<void> {
    const walletPath = need(values, 'wallet')
    const creator = await loadWallet(walletPath)
    const lotId = BigInt(optional(values, 'lot-id') ?? '1')
    const lot = await lotAddress(creator.address, lotId)
    const quoteDecimals = Number(optional(values, 'quote-decimals') ?? '9')
    const reserve = units(need(values, 'reserve'), quoteDecimals)
    const out = resolve(need(values, 'out'))
    if (existsSync(join(out, PLAN))) throw new Usage(`${out} already holds a sealed lot`)

    const { rpc } = connect(values)
    if (await readLot(rpc, lot)) throw new Usage(`Lot number ${lotId} of this wallet is already on the chain. Pick another with --lot-id.`)

    const { files, facts } = readWork(values)
    const media = new Map(files.map((file) => [file.path.normalize('NFC'), file.media]))
    const { stream, entries } = pack(files)
    const masterKey = newMasterKey()
    const sealed = seal(stream, new Uint8Array(getAddressEncoder().encode(lot)), masterKey)
    console.log(`Packed ${entries.length} ${entries.length === 1 ? 'file' : 'files'} into ${sealed.pieces} pieces of ${sealed.pieceSize / 1024} KiB.`)

    const keyFile = resolve(optional(values, 'key-file') ?? join(homedir(), '.sold-to-everyone', `${lot}.key.json`))
    saveMasterKey(keyFile, lot, masterKey)
    await confirmBackup(keyFile, masterKey, values)

    mkdirSync(out, { recursive: true })
    const storage = await storageFor(optional(values, 'storage') ?? 'folder', out, creator)
    console.log(`Storing the locked pieces in: ${storage.name}`)
    if (storage.name.includes('permanent')) await confirm('This upload is public and can never be deleted.', values)
    const parts = await uploadPieces(storage, sealed.ciphers, (done, total) => console.log(`  part ${done} of ${total}`))

    const title = need(values, 'title')
    const manifest: Manifest = {
        format: 's2e/1', lot, title,
        author: need(values, 'author'),
        description: optional(values, 'description') ?? '',
        license: need(values, 'license'),
        facts,
        files: entries.map(({ path, size }) => ({ path, size, ...(media.get(path) && { media: media.get(path)! }) })),
        streamBytes: stream.length, pieces: sealed.pieces, pieceSize: sealed.pieceSize,
        keyRoot: bytesToHex(sealed.keyRoot), cipherRoot: bytesToHex(sealed.cipherRoot),
        parts,
        name: (optional(values, 'name') ?? title).slice(0, 32),
        symbol: optional(values, 'symbol') ?? 'LOT',
    }
    const encoded = encodeManifest(manifest)
    const plan: Plan = {
        lot, lotId: String(lotId), creator: creator.address,
        payout: optional(values, 'payout') ?? creator.address,
        quoteMint: need(values, 'quote-mint'), quoteDecimals,
        reserve: String(reserve),
        graceSeconds: Number(optional(values, 'grace-hours') ?? DEFAULT_GRACE_SECONDS / 3600) * 3600,
        ...(optional(values, 'config') && { config: optional(values, 'config')! }),
        manifestUri: await storage.put(encoded, 'application/json'),
        manifestHash: hashManifest(encoded),
        keyRoot: manifest.keyRoot, cipherRoot: manifest.cipherRoot,
        pieces: sealed.pieces, pieceSize: sealed.pieceSize,
        name: manifest.name, symbol: manifest.symbol, keyFile,
    }
    writeFileSync(join(out, 'manifest.json'), encoded)
    writeFileSync(join(out, PLAN), `${JSON.stringify(plan, null, 2)}\n`)
    console.log(`\nSealed. Lot ${lot}\nManifest ${plan.manifestUri}\nNext: s2e open ${out} --wallet ${walletPath}`)
}

export async function openCommand(folder: string | undefined, values: Values): Promise<LotView> {
    if (!folder || !existsSync(join(folder, PLAN))) throw new Usage('Give the folder that "s2e seal" made.')
    const plan = JSON.parse(readFileSync(join(folder, PLAN), 'utf8')) as Plan
    const creator = await loadWallet(need(values, 'wallet'))
    if (creator.address !== plan.creator) throw new Usage(`This lot was sealed for ${plan.creator}, not ${creator.address}`)
    const { cluster, rpc } = connect(values)
    const lot = address(plan.lot)
    const lotBytes = new Uint8Array(getAddressEncoder().encode(lot))
    const masterKey = loadMasterKey(plan.keyFile, plan.lot)
    const reserve = BigInt(plan.reserve)

    const view = await openLot({
        rpc,
        run: runWith(rpc, creator, ({ name }, signature) => console.log(`  ${name}: ${cluster.explorer('tx', signature)}`)),
        creator, payer: creator,
        args: {
            lotId: BigInt(plan.lotId), payout: address(plan.payout),
            manifestHash: hexToBytes(plan.manifestHash), keyRoot: hexToBytes(plan.keyRoot), cipherRoot: hexToBytes(plan.cipherRoot),
            pieces: plan.pieces, pieceSize: plan.pieceSize, quoteMint: address(plan.quoteMint), reserve, raisePercent: RAISE_PERCENT, graceSeconds: plan.graceSeconds,
        },
        previewFor: (index) => previewProof(lotBytes, plan.pieces, masterKey, index),
        terms: houseTerms(Number(reserve) / 10 ** plan.quoteDecimals, plan.quoteDecimals),
        ...(plan.config && { config: address(plan.config) as Address }),
        name: plan.name, symbol: plan.symbol, uri: plan.manifestUri,
    })
    console.log(`Open for bids. Lot ${lot}\n${cluster.explorer('address', lot)}`)
    return view
}
