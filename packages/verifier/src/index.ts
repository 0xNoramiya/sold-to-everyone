/**
 * Checks a lot from chain data and storage alone. It never talks to the site.
 *
 * Runs in a browser and in Node. The caller brings an RPC connection.
 */
import {
    houseAddress,
    programStatus,
    readLot,
    readMetadata,
    type LotView,
    type ProgramStatus,
    type Stage,
} from '@sold-to-everyone/client'
import {
    bytesToHex,
    cipherRoot,
    decodeManifest,
    decryptPiece,
    describePiece,
    downloadPieces,
    equalBytes,
    fetchHttp,
    hashManifest,
    isCommitFacts,
    matchesCommit,
    matchesKeyRoot,
    PREVIEWS,
    unpack,
    unseal,
    type FetchUri,
    type Manifest,
    type PiecePreview,
    type WorkFile,
} from '@sold-to-everyone/sealer'
import { getAddressEncoder, type Address, type Rpc, type SolanaRpcApi } from '@solana/kit'

export type Check = {
    id: 'lot' | 'pool' | 'manifest' | 'numbers' | 'storage' | 'previews' | 'key' | 'files' | 'commit' | 'program'
    /** `null` means there is nothing to check yet. That is not a failure. */
    ok: boolean | null
    title: string
    detail: string
}

export type Report = {
    checks: Check[]
    /** True if nothing failed. */
    ok: boolean
    stage: Stage | null
    view: LotView | null
    manifest: Manifest | null
    previews: PiecePreview[]
    /** The work itself. Only set once the key is public and everything adds up. */
    files: WorkFile[] | null
    program: ProgramStatus | null
}

export type VerifyInput = {
    rpc: Rpc<SolanaRpcApi>
    lot: Address
    fetchUri?: FetchUri
    /** Where the manifest is. Needed only before bidding opens. After that the coin's metadata says. */
    manifestUri?: string
    onCheck?: (check: Check) => void
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const hex = (bytes: ArrayLike<number>) => bytesToHex(Uint8Array.from(bytes))

export async function verifyLot({ rpc, lot: address, fetchUri = fetchHttp, manifestUri, onCheck }: VerifyInput): Promise<Report> {
    const report: Report = { checks: [], ok: false, stage: null, view: null, manifest: null, previews: [], files: null, program: null }
    const say = (id: Check['id'], ok: Check['ok'], title: string, detail: string) => {
        const check = { id, ok, title, detail }
        report.checks.push(check)
        onCheck?.(check)
        return ok
    }
    const finish = () => {
        report.ok = report.checks.every(({ ok }) => ok !== false)
        return report
    }

    // 1. The lot.
    const view = await readLot(rpc, address)
    if (!view) {
        say('lot', false, 'The lot exists', 'There is no lot at this address.')
        return finish()
    }
    const { lot } = view
    Object.assign(report, { view, stage: view.stage })
    const lotBytes = new Uint8Array(getAddressEncoder().encode(address))
    say('lot', true, 'The lot exists', `${lot.pieces} pieces of ${lot.pieceSize / 1024} KiB, committed at slot ${lot.commitSlot}.`)

    // 2. Who can take money out of the pool.
    if (view.curve) {
        const { pool, config } = view.curve
        const house = await houseAddress()
        const held = pool.creator === address && config.feeClaimer === house && config.leftoverReceiver === house
        say('pool', held, 'The creator cannot reach the money', held
            ? 'The lot holds the creator role in the Meteora pool, and the House holds the other one.'
            : 'Somebody other than the lot holds a role in the pool.')
    } else say('pool', null, 'The creator cannot reach the money', 'Bidding has not opened, so there is no pool.')

    // 3. The manifest.
    const uri = view.curve ? ((await readMetadata(rpc, lot.baseMint))?.uri ?? manifestUri) : manifestUri
    if (!uri) {
        say('manifest', null, 'The manifest is the committed one', 'Its address is not on the chain until bidding opens.')
        return finish()
    }
    let manifest: Manifest
    try {
        const bytes = await fetchUri(uri, (candidate) => hashManifest(candidate) === hex(lot.manifestHash))
        const same = hashManifest(bytes) === hex(lot.manifestHash)
        say('manifest', same, 'The manifest is the committed one', same ? `Its hash is ${hex(lot.manifestHash)}.` : 'The file in storage has a different hash.')
        if (!same) return finish()
        manifest = decodeManifest(bytes)
    } catch (error) {
        say('manifest', false, 'The manifest is the committed one', words(error))
        return finish()
    }
    report.manifest = manifest

    const mismatches = [
        manifest.lot !== address && 'lot address',
        manifest.pieces !== lot.pieces && 'piece count',
        manifest.pieceSize !== lot.pieceSize && 'piece size',
        manifest.keyRoot !== hex(lot.keyRoot) && 'key root',
        manifest.cipherRoot !== hex(lot.cipherRoot) && 'ciphertext root',
    ].filter(Boolean)
    say('numbers', mismatches.length === 0, 'Its numbers match the chain', mismatches.length === 0 ? 'Address, sizes and both roots agree.' : `These differ: ${mismatches.join(', ')}.`)

    // 4. The locked pieces.
    let ciphers: Uint8Array[]
    try {
        ciphers = await downloadPieces(manifest.parts, manifest.pieceSize, fetchUri)
        const same = equalBytes(cipherRoot(ciphers), Uint8Array.from(lot.cipherRoot))
        say('storage', same, 'Storage holds the locked work', same ? `All ${ciphers.length} pieces are there and hash to the committed root.` : 'The pieces in storage are not the committed ones.')
        if (!same) return finish()
    } catch (error) {
        say('storage', false, 'Storage holds the locked work', words(error))
        return finish()
    }

    // 5. The previews.
    const opened = lot.drawn.map((index, place) => ({ index, place })).filter(({ place }) => lot.opened & (1 << place))
    const broken: number[] = []
    for (const { index, place } of opened) {
        try {
            const piece = decryptPiece(lotBytes, index, Uint8Array.from(lot.previewKeys[place]!), ciphers[index]!)
            report.previews.push(describePiece(manifest, index, piece))
        } catch {
            broken.push(index)
        }
    }
    report.previews.sort((a, b) => a.index - b.index)
    if (opened.length === 0) say('previews', null, 'The previews open', 'None are open yet.')
    else {
        const unreadable = report.previews.filter(({ readable }) => !readable).length
        say('previews', broken.length === 0, 'The previews open', broken.length > 0
            ? `Pieces ${broken.join(', ')} do not decrypt with their published keys.`
            : `${opened.length} of ${PREVIEWS} are open.${unreadable > 0 ? ` ${unreadable} of them decrypt but cannot be shown in a useful way.` : ''}`)
    }

    // 6. The key and the work.
    if (!lot.keyPublished) say('key', null, 'The key fits', 'The creator has not published it.')
    else {
        const key = Uint8Array.from(lot.masterKey)
        const fits = matchesKeyRoot(lotBytes, lot.pieces, key, Uint8Array.from(lot.keyRoot))
        say('key', fits, 'The key fits', fits ? 'It gives exactly the committed key root.' : 'It does not match the committed key root.')
        try {
            const files = unpack(unseal(ciphers, lotBytes, key))
            const listed = files.length === manifest.files.length && files.every(({ path, data }, i) => manifest.files[i]!.path === path && manifest.files[i]!.size === data.length)
            say('files', listed, 'The work is what was promised', listed ? `${files.length} ${files.length === 1 ? 'file' : 'files'}, ${manifest.streamBytes.toLocaleString('en')} bytes, all as listed.` : 'The files inside are not the ones in the manifest.')
            report.files = files
            if (isCommitFacts(manifest.facts)) {
                const same = matchesCommit(files, manifest.facts)
                say('commit', same, 'It is the commit it says it is', same ? `The files hash to git commit ${manifest.facts.commit}.` : `The files are not git commit ${manifest.facts.commit}.`)
            }
        } catch (error) {
            say('files', false, 'The work is what was promised', `It does not decrypt: ${words(error)}`)
        }
    }

    // 7. The program itself.
    report.program = await programStatus(rpc)
    if (report.program) {
        const { upgradeAuthority } = report.program
        say('program', upgradeAuthority ? null : true, 'Nobody can change the program', upgradeAuthority ? `Not yet. ${upgradeAuthority} can still upgrade it.` : 'Its upgrade authority is gone for good.')
    }
    return finish()
}
