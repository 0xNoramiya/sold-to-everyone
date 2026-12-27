import {
    bid,
    claimRefund,
    collectBidFees,
    collectPoolFees,
    collectRaise,
    createConfig,
    createLot,
    dammPoolAddress,
    declareDefault,
    decodeLotData,
    drawPreviews,
    houseTerms,
    lotAddress,
    migrate,
    openBidding,
    openPreviews,
    publishKey,
    sellBack,
    tokenAccount,
    type Lot,
} from './client.js'
import { getPositionDecoder, POSITION_DISCRIMINATOR } from '@meteora-ag/cp-amm-sdk'
import { getPoolConfigDecoder, getVirtualPoolDecoder, type ConfigParameters, type PoolConfig } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getCreateAccountInstruction } from '@solana-program/system'
import {
    getCreateAssociatedTokenIdempotentInstruction,
    getInitializeMint2Instruction,
    getMintDecoder,
    getMintSize,
    getMintToInstruction,
    getTokenDecoder,
    TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token'
import { draw, newMasterKey, pack, previewProof, seal, sha256Bytes, type Sealed, type WorkFile } from './sealer.js'
import { generateKeyPairSigner, getAddressEncoder, getBase58Decoder, type Address, type Instruction, type KeyPairSigner } from '@solana/kit'
import type { Chain, Sent } from './chain.js'

export const TSOL = 1_000_000_000n

/** 80 KB of readable text, so 1 KiB pieces and 80-odd of them. */
export function sampleWork(bytes = 80_000): WorkFile[] {
    let text = ''
    for (let i = 1; text.length < bytes; i++) text += `Line ${i}. The hammer falls once, and then it belongs to everybody.\n`
    return [
        { path: 'book/chapter-1.txt', data: new TextEncoder().encode(text.slice(0, bytes)) },
        { path: 'LICENSE', data: new TextEncoder().encode('CC0-1.0\n') },
    ]
}

/** Test money, and helpers to read balances. */
export class Bank {
    private constructor(
        readonly chain: Chain,
        readonly authority: KeyPairSigner,
        readonly mint: Address,
    ) {}

    static async open(chain: Chain): Promise<Bank> {
        const authority = await chain.wallet()
        const mint = await generateKeyPairSigner()
        const space = getMintSize()
        await chain.send(
            [
                getCreateAccountInstruction({
                    payer: authority,
                    newAccount: mint,
                    lamports: chain.svm.minimumBalanceForRentExemption(BigInt(space)),
                    space,
                    programAddress: TOKEN_PROGRAM_ADDRESS,
                }),
                getInitializeMint2Instruction({ mint: mint.address, decimals: 9, mintAuthority: authority.address }),
            ],
            authority,
        )
        return new Bank(chain, authority, mint.address)
    }

    async bidder(quote: bigint): Promise<KeyPairSigner> {
        const wallet = await this.chain.wallet()
        await this.give(wallet.address, quote)
        return wallet
    }

    async give(owner: Address, amount: bigint): Promise<void> {
        const token = await tokenAccount(owner, this.mint)
        await this.chain.send(
            [
                getCreateAssociatedTokenIdempotentInstruction({ payer: this.authority, owner, mint: this.mint, ata: token }),
                getMintToInstruction({ mint: this.mint, token, mintAuthority: this.authority, amount }),
            ],
            this.authority,
        )
    }

    balance = (owner: Address, mint: Address = this.mint): Promise<bigint> => balanceOf(this.chain, owner, mint)
}

/** Finding an address takes a few hundred hashes, and the random tests read thousands of balances. */
const found = new Map<string, Promise<Address>>()
const knownAccount = (owner: Address, mint: Address): Promise<Address> => {
    const key = `${owner} ${mint}`
    return found.get(key) ?? found.set(key, tokenAccount(owner, mint)).get(key)!
}

export async function balanceOf(chain: Chain, owner: Address, mint: Address): Promise<bigint> {
    const token = await knownAccount(owner, mint)
    return chain.exists(token) ? getTokenDecoder().decode(chain.data(token)).amount : 0n
}

export const amountIn = (chain: Chain, account: Address): bigint => getTokenDecoder().decode(chain.data(account)).amount
export const supplyOf = (chain: Chain, mint: Address): bigint => getMintDecoder().decode(chain.data(mint)).supply

type Options = { reserve?: number; grace?: number; payout?: Address; terms?: ConfigParameters; files?: WorkFile[]; raisePercent?: number; quoteMint?: Address; tamper?: (lot: Uint8Array, pieces: number) => Uint8Array }

/** Drives one lot through its life. Each step is one or more real transactions. */
export class TestLot {
    pool!: Address
    config!: Address
    baseMint!: Address
    slotHash!: Uint8Array
    readonly bidders: KeyPairSigner[] = []
    lastSent?: Sent

    private constructor(
        readonly chain: Chain,
        readonly bank: Bank,
        readonly creator: KeyPairSigner,
        readonly address: Address,
        readonly masterKey: Uint8Array,
        readonly stream: Uint8Array,
        readonly sealed: Sealed,
        readonly options: Options,
    ) {}

    static nextId = 0n

    static async commit(chain: Chain, bank: Bank, options: Options = {}): Promise<TestLot> {
        const creator = await chain.wallet()
        const lotId = TestLot.nextId++
        const address = await lotAddress(creator.address, lotId)
        const masterKey = newMasterKey()
        const { stream } = pack(options.files ?? sampleWork())
        const lotBytes = new Uint8Array(getAddressEncoder().encode(address))
        const sealed = seal(stream, lotBytes, masterKey)
        if (options.tamper) sealed.keyRoot = options.tamper(lotBytes, sealed.pieces)
        const { instructions } = await createLot({
            creator,
            payer: creator,
            args: {
                lotId,
                payout: options.payout ?? creator.address,
                manifestHash: sha256Bytes(stream),
                keyRoot: sealed.keyRoot,
                cipherRoot: sealed.cipherRoot,
                pieces: sealed.pieces,
                pieceSize: sealed.pieceSize,
                quoteMint: options.quoteMint ?? bank.mint,
                reserve: BigInt(Math.round((options.reserve ?? 100) * 1e9)),
                raisePercent: options.raisePercent ?? 70,
                graceSeconds: options.grace ?? 3600,
            },
        })
        await chain.send(instructions, creator)
        return new TestLot(chain, bank, creator, address, masterKey, stream, sealed, options)
    }

    /** A lot with everything done up to and including `open_bidding`. */
    static async open(chain: Chain, bank: Bank, options: Options = {}): Promise<TestLot> {
        const lot = await TestLot.commit(chain, bank, options)
        await lot.passDrawSlot()
        await chain.send(drawPreviews(lot.address), lot.creator)
        await lot.openPreviews()
        await lot.openBidding()
        return lot
    }

    get bytes(): Uint8Array {
        return new Uint8Array(getAddressEncoder().encode(this.address))
    }

    get state(): Lot {
        return decodeLotData(this.chain.data(this.address))
    }

    get poolState() {
        return getVirtualPoolDecoder().decode(this.chain.data(this.pool)).poolState
    }

    get configState(): PoolConfig {
        return getPoolConfigDecoder().decode(this.chain.data(this.config))
    }

    /** Fills `SlotHashes` so that the target slot has passed. Returns the slots it wrote. */
    async passDrawSlot(options: { newest?: bigint; missing?: bigint[]; count?: number } = {}): Promise<void> {
        const { targetSlot } = this.state
        const newest = options.newest ?? targetSlot + 3n
        const hashes = Array.from({ length: options.count ?? 40 }, (_, i) => newest - BigInt(i))
            .filter((slot) => slot >= 0n && !options.missing?.includes(slot))
            .map((slot) => ({ slot, hash: slotHashText(slot) }))
        this.chain.svm.setSlotHashes(hashes)
        const drawing = hashes.map(({ slot }) => slot).filter((slot) => slot >= targetSlot).at(-1)
        if (drawing !== undefined) this.slotHash = slotHashBytes(drawing)
    }

    get expectedDraw(): number[] {
        return draw(this.slotHash, this.bytes, this.sealed.keyRoot, this.sealed.pieces)
    }

    previews(master = this.masterKey) {
        return this.state.drawn.map((index) => previewProof(this.bytes, this.sealed.pieces, master, index))
    }

    async openPreviews(): Promise<void> {
        for (const group of openPreviews(this.address, this.previews())) await this.chain.send(group, this.creator)
    }

    async createConfig(terms = this.options.terms ?? houseTerms(this.options.reserve ?? 100)): Promise<Address> {
        const config = await generateKeyPairSigner()
        const instructions = await createConfig(this.chain.rpc, { config, payer: this.creator, quoteMint: this.state.quoteMint, terms })
        this.lastSent = await this.chain.send(instructions, this.creator)
        return config.address
    }

    async openingInstructions(config: Address): Promise<{ pool: Address; baseMint: Address; instructions: Instruction[] }> {
        const baseMint = await generateKeyPairSigner()
        const opening = await openBidding(this.chain.rpc, {
            creator: this.creator,
            payer: this.creator,
            lot: this.address,
            baseMint,
            config,
            quoteMint: this.state.quoteMint,
            name: 'Lot 001: Sold to Everyone',
            symbol: 'LOT001',
            uri: 'ar://AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        })
        return { ...opening, baseMint: baseMint.address }
    }

    async openBidding(config?: Address) {
        this.config = config ?? (await this.createConfig())
        const { pool, baseMint, instructions } = await this.openingInstructions(this.config)
        const sent = await this.chain.send(instructions, this.creator)
        this.pool = pool
        this.baseMint = baseMint
        return sent
    }

    async bid(bidder: KeyPairSigner, amount: bigint) {
        return this.chain.send(await bid(this.chain.rpc, { pool: this.pool, bidder, amount, minimumTokens: 0n }), bidder)
    }

    async sellBack(bidder: KeyPairSigner, tokens: bigint) {
        return this.chain.send(await sellBack(this.chain.rpc, { pool: this.pool, bidder, tokens, minimumQuote: 0n }), bidder)
    }

    /** One bidder meets the whole reserve. */
    async hammer(): Promise<KeyPairSigner> {
        const reserve = this.state.reserve
        const bidder = await this.bank.bidder(reserve * 2n)
        await this.bid(bidder, reserve * 2n)
        this.bidders.push(bidder)
        return bidder
    }

    publish = (payer: KeyPairSigner = this.creator, key = this.masterKey) => this.chain.send(publishKey(this.address, key), payer)
    collectRaise = async (payer: KeyPairSigner = this.creator) => this.chain.send(await collectRaise(this.address, this.state, payer), payer)
    collectBidFees = async (payer: KeyPairSigner = this.creator) => this.chain.send(await collectBidFees(this.address, this.state, payer), payer)
    declareDefault = async (payer: KeyPairSigner = this.creator) => this.chain.send(await declareDefault(this.address, this.state, payer), payer)
    claimRefund = async (holder: KeyPairSigner, amount: bigint) => this.chain.send(await claimRefund(this.address, this.state, holder, amount), holder)

    async migrate(payer: KeyPairSigner) {
        const { instructions } = await migrate(this.chain.rpc, this.pool, payer)
        return this.chain.send(instructions, payer)
    }

    /** Every DAMM v2 position on this lot's pool. */
    async positions() {
        const dammPool = await dammPoolAddress(this.state)
        return this.chain.svm
            .getProgramAccounts('cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG' as Address)
            .filter(({ data }) => POSITION_DISCRIMINATOR.every((byte, i) => data[i] === byte))
            .map(({ address, data }) => ({ address, ...getPositionDecoder().decode(data) }))
            .filter(({ pool }) => pool === dammPool)
    }

    async collectPoolFees(payer: KeyPairSigner = this.creator) {
        const [position] = await this.positions()
        return this.chain.send(await collectPoolFees(this.address, this.state, payer, position!), payer)
    }

    /** Opens an account for this lot's coin and returns its address. */
    async emptyAccount(owner: KeyPairSigner): Promise<Address> {
        const ata = await tokenAccount(owner.address, this.baseMint)
        await this.chain.send([getCreateAssociatedTokenIdempotentInstruction({ payer: owner, owner: owner.address, mint: this.baseMint, ata })], owner)
        return ata
    }

    tokens = (owner: Address): Promise<bigint> => balanceOf(this.chain, owner, this.baseMint)
}

const slotHashBytes = (slot: bigint): Uint8Array => sha256Bytes(new TextEncoder().encode(`slot ${slot}`))
const slotHashText = (slot: bigint): string => getBase58Decoder().decode(slotHashBytes(slot))
