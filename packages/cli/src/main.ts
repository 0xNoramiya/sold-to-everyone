#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { Refused } from '@sold-to-everyone/client'
import { Usage, type Values } from './options.js'
import { openCommand, sealCommand } from './seal.js'
import { bidCommand, crankCommand, publishCommand, refundCommand, sellCommand, showCommand, verifyCommand, waitCommand } from './trade.js'

const HELP = `s2e: sell a finished work exactly once, to everyone.

For creators
  s2e seal     --work <folder> | --repo <path> [--commit <hash>]
               --title <text> --author <text> --license <text> --reserve <amount>
               --quote-mint <address> --wallet <keypair.json> --out <new folder>
               [--lot-id <number>] [--grace-hours <hours>] [--payout <address>]
               [--storage folder|turbo-sandbox|turbo-permanent|http://localhost:...] [--key-file <path>]
               [--description <text>] [--name <coin name>] [--symbol <ticker>]
               [--config <address>] [--keep-media]
  s2e open     <folder from seal> --wallet <keypair.json>
  s2e publish  <lot> --key-file <path> --wallet <keypair.json> [--give-it-away]
  s2e wait     <lot> --key-file <path> --wallet <keypair.json>
               stays running and publishes as soon as the hammer falls

For everyone
  s2e show     <lot>
  s2e bid      <lot> <amount> --wallet <keypair.json>
  s2e sell     <lot> --wallet <keypair.json>
  s2e refund   <lot> --wallet <keypair.json>
  s2e verify   <lot> [--out <folder>] [--manifest <address>] [--storage-folder <path>]
  s2e crank    <lot> --wallet <keypair.json> [--pool-fees]

Everywhere: [--cluster localnet|devnet] [--rpc <url>] [--quote-decimals <n>] [--yes]
`

const text = { type: 'string' } as const
const flag = { type: 'boolean' } as const

async function main(): Promise<void> {
    const { values: parsed, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            work: text, repo: text, commit: text, title: text, author: text, license: text, description: text, name: text, symbol: text,
            reserve: text, 'quote-mint': text, 'quote-decimals': text, wallet: text, out: text, 'lot-id': text, 'grace-hours': text, payout: text,
            storage: text, 'key-file': text, config: text, cluster: text, rpc: text, manifest: text, 'storage-folder': text,
            'keep-media': flag, 'skip-backup-check': flag, 'give-it-away': flag, 'pool-fees': flag, yes: flag, help: flag,
            'i-understand-mainnet-is-not-audited': flag,
        },
    })
    const values: Values = parsed
    const [command, first, second] = positionals
    if (!command || values.help) return void console.log(HELP)
    switch (command) {
        case 'seal': return sealCommand(values)
        case 'open': return void (await openCommand(first, values))
        case 'publish': return publishCommand(first, values)
        case 'wait': return waitCommand(first, values)
        case 'show': return showCommand(first, values)
        case 'bid': return bidCommand(first, second, values)
        case 'sell': return sellCommand(first, values)
        case 'refund': return refundCommand(first, values)
        case 'verify': return verifyCommand(first, values)
        case 'crank': return crankCommand(first, values)
        default: throw new Usage(`Unknown command: ${command}. Run "s2e --help".`)
    }
}

main().catch((error: unknown) => {
    const known = error instanceof Usage || error instanceof Refused || (error instanceof TypeError && 'code' in error)
    console.error(known ? (error as Error).message : error)
    process.exitCode = 1
})
