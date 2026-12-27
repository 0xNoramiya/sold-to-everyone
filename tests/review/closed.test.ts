import { getCreateAccountInstruction } from '@solana-program/system'
import { getInitializeMint2Instruction, getMintSize, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import { generateKeyPairSigner } from '@solana/kit'
import { beforeEach, describe, expect, test } from 'vitest'
import { Chain } from '../helpers/chain.js'
import * as client from '../helpers/client.js'
import { refuses } from '../helpers/errors.js'
import { Bank, TestLot, TSOL } from '../helpers/lot.js'
import { craftedTerms, sol } from './curves.js'

/**
 * Four holes that an attack review found before the first deploy. Each of these used to open a
 * lot and then take money from the room or stop a default. SECURITY.md tells the story.
 */
describe('holes that are closed', () => {
    let chain: Chain, bank: Bank
    beforeEach(async () => {
        chain = await Chain.start()
        bank = await Bank.open(chain)
    })

    test('a quote token that somebody can freeze', async () => {
        const [authority, freezer, mint] = [await chain.wallet(), await chain.wallet(), await generateKeyPairSigner()]
        const space = getMintSize()
        await chain.send([
            getCreateAccountInstruction({ payer: authority, newAccount: mint, lamports: chain.svm.minimumBalanceForRentExemption(BigInt(space)), space, programAddress: TOKEN_PROGRAM_ADDRESS }),
            getInitializeMint2Instruction({ mint: mint.address, decimals: 9, mintAuthority: authority.address, freezeAuthority: freezer.address }),
        ], authority)
        await refuses(TestLot.open(chain, bank, { quoteMint: mint.address }), client.SOLD_TO_EVERYONE_ERROR__QUOTE_MINT_CAN_FREEZE)
    })

    test('a curve that sells half the tokens cheap and half dear', async () => {
        const terms = craftedTerms(100, 70, [{ to: 1.0005, tokens: 50 }, { to: 1.398, tokens: 0.01 }, { to: 1.3985, tokens: 50 }])
        await refuses(TestLot.open(chain, bank, { terms }), client.SOLD_TO_EVERYONE_ERROR__TERMS_CURVE_SHAPE)
    })

    test('a raise so high that a default pays the first buyer', async () => {
        for (const raisePercent of [76, 80, 99]) await refuses(TestLot.commit(chain, bank, { raisePercent }), client.SOLD_TO_EVERYONE_ERROR__BAD_RAISE)
    })

    test('a handful of tokens, too few for a bid to buy one', async () => {
        const terms = craftedTerms(100, 70, [{ to: 1.3999, tokens: 1 }], 24.5)
        await refuses(TestLot.open(chain, bank, { terms }), client.SOLD_TO_EVERYONE_ERROR__TERMS_SUPPLY)
    })
})

test('a creator who bids first and then defaults on purpose loses, on house terms', async () => {
    const chain = await Chain.start()
    const bank = await Bank.open(chain)
    for (const first of [1n, 5n, 20n]) {
        const lot = await TestLot.open(chain, bank)
        const start = 500n * TSOL
        await bank.give(lot.creator.address, start)
        await lot.bid(lot.creator, first * TSOL)
        await lot.hammer()
        chain.wait(3601n)
        await lot.declareDefault(lot.creator)
        await lot.claimRefund(lot.creator, await lot.tokens(lot.creator.address))
        expect(sol((await bank.balance(lot.creator.address)) - start)).toBeLessThan(0)
    }
})
