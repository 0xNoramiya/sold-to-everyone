/**
 * Runs every command of the `s2e` tool against a local chain, the way a person would.
 *   scripts/localnet.sh &   then   node scripts/cli-check.ts <funded keypair.json> <new folder>
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { generateKeyPairSigner } from '@solana/kit'
import { send } from '@sold-to-everyone/client'
import { connect, createTestMoney, giveTo, loadWallet, walletAt } from './lib.ts'

const [bankPath, folder] = [process.argv[2], process.argv[3]]
if (!bankPath || !folder) throw new Error('Usage: node scripts/cli-check.ts <funded keypair.json> <new folder>')
if (existsSync(folder)) throw new Error(`${folder} already exists`)
const at = (...parts: string[]) => join(resolve(folder), ...parts)
const tool = resolve(import.meta.dirname, '../packages/cli/dist/main.js')
const env = { ...process.env, S2E_CLUSTER: 'localnet' }

const { rpc } = connect('localnet')
const bank = await loadWallet(bankPath)
const mint = await generateKeyPairSigner()
await send(rpc, await createTestMoney(rpc, bank, mint), bank, 60_000, 'confirmed')
const people = { creator: 0n, alice: 10n, bob: 20n }
for (const [name, money] of Object.entries(people)) {
    const wallet = await walletAt(at(`${name}.json`))
    await send(rpc, await giveTo(wallet.address, bank, mint.address, 200_000_000n, money * 1_000_000_000n), bank, 60_000, 'confirmed')
}

const run = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [tool, ...args], { env, encoding: 'utf8' })
    console.log(`$ s2e ${args.join(' ').replaceAll(resolve(folder), '.')}\n${(stdout + stderr).trimEnd().split('\n').map((line) => `    ${line}`).join('\n')}`)
    return { ok: status === 0, text: stdout + stderr }
}
const wallet = (name: keyof typeof people) => ['--wallet', at(`${name}.json`)]
const works = (result: { ok: boolean; text: string }, expected: RegExp) => { assert.ok(result.ok, result.text); assert.match(result.text, expected) }
const refuses = (result: { ok: boolean; text: string }, expected: RegExp) => { assert.ok(!result.ok, 'it went through'); assert.match(result.text, expected); assert.doesNotMatch(result.text, /at async|node:internal/) }

mkdirSync(at('work', 'chapters'), { recursive: true })
writeFileSync(at('work', 'chapters', 'one.txt'), 'The hammer fell and nobody owned it. '.repeat(2500))
writeFileSync(at('work', 'readme.md'), '# A small work\n')

const seal = ['seal', '--work', at('work'), '--title', 'A small work', '--author', 'Nobody', '--license', 'CC0-1.0', '--reserve', '10',
    '--quote-mint', mint.address, ...wallet('creator'), '--out', at('lot'), '--key-file', at('key.json'), '--grace-hours', '1']
refuses(run(...seal.filter((part) => part !== '--license' && part !== 'CC0-1.0'), '--skip-backup-check'), /--license is missing/)
works(run(...seal, '--key-file', at('key2.json'), '--skip-backup-check'), /Sealed\. Lot/)
const keyFile = at('key2.json')
const lot = (JSON.parse(readFileSync(at('lot', 'plan.json'), 'utf8')) as { lot: string }).lot
refuses(run('show', lot), /There is no lot/)
refuses(run('open', at('lot'), ...wallet('alice')), /sealed for/)
works(run('open', at('lot'), ...wallet('creator')), /Open for bids/)
works(run('show', lot), /Stage: bidding/)
refuses(run('publish', lot, '--key-file', keyFile, ...wallet('creator'), '--yes'), /The hammer has not fallen/)
refuses(run('refund', lot, ...wallet('alice')), /not paying refunds/)
refuses(run('sell', lot, ...wallet('alice'), '--yes'), /holds nothing/)
refuses(run('bid', lot, 'lots', ...wallet('alice'), '--yes'), /not an amount/)
works(run('bid', lot, '4', ...wallet('alice'), '--yes'), /tx\//)
works(run('sell', lot, ...wallet('alice'), '--yes'), /Sell back|tx\//)
works(run('bid', lot, '3', ...wallet('alice'), '--yes'), /tx\//)
refuses(run('bid', lot, '9', ...wallet('alice'), '--yes'), /not enough/)
works(run('verify', lot, '--storage-folder', at('lot', 'storage')), / ok /)

const watcher = spawn(process.execPath, [tool, 'wait', lot, '--key-file', keyFile, ...wallet('creator'), '--yes'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let watched = ''
for (const stream of [watcher.stdout, watcher.stderr]) stream.on('data', (data: Buffer) => { watched += data.toString() })
const finished = new Promise<number | null>((done) => watcher.on('exit', done))
works(run('bid', lot, '20', ...wallet('bob'), '--yes'), /only needs/)
const code = await finished
console.log(`$ s2e wait\n${watched}`)
assert.equal(code, 0)
assert.match(watched, /Sold to everyone/)

works(run('show', lot), /Stage: free/)
refuses(run('wait', lot, '--key-file', keyFile, ...wallet('creator'), '--yes'), /already public/)
refuses(run('sell', lot, ...wallet('alice'), '--yes'), /The hammer has fallen/)
works(run('crank', lot, ...wallet('bob')), /Nothing to do|: /)
works(run('verify', lot, '--storage-folder', at('lot', 'storage'), '--out', at('copy')), /Your copy is in/)
for (const file of ['chapters/one.txt', 'readme.md']) assert.deepEqual(readFileSync(at('copy', file)), readFileSync(at('work', file)))
console.log('\nEvery command did what it says, and the copy is identical.')
