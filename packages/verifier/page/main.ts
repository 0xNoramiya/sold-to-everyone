import { address, createSolanaRpc, isAddress, type Rpc, type SolanaRpcApi } from '@solana/kit'
import { verifyLot, type Check } from '../src/index.js'

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const [form, lot, rpc, out] = [find<HTMLFormElement>('form'), find<HTMLInputElement>('lot'), find<HTMLInputElement>('rpc'), find<HTMLDivElement>('out')]

// Everything from the chain and from storage goes in as text, never as HTML.
function add<K extends keyof HTMLElementTagNameMap>(parent: Element, tag: K, text = ''): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag)
    element.textContent = text
    parent.append(element)
    return element
}

async function run(): Promise<void> {
    out.replaceChildren()
    if (!isAddress(lot.value.trim())) return void add(out, 'p', 'That is not a Solana address.')
    const list = add(out, 'ol')
    const show = ({ ok, title, detail }: Check) => {
        const row = add(list, 'li')
        add(row, 'b', ok === null ? 'Not yet' : ok ? 'Yes' : 'NO')
        add(row, 'span', `${title}. ${detail}`)
    }
    try {
        const report = await verifyLot({ rpc: createSolanaRpc(rpc.value) as Rpc<SolanaRpcApi>, lot: address(lot.value.trim()), onCheck: show })
        add(out, 'h2', report.ok ? 'Everything that can be checked is right.' : 'Something is wrong with this lot.')
        for (const { path, data } of report.ok ? (report.files ?? []) : []) {
            const link = add(add(out, 'p'), 'a', `Save ${path} (${data.length.toLocaleString('en')} bytes)`)
            link.href = URL.createObjectURL(new Blob([data as BlobPart]))
            link.download = path.split('/').at(-1)!
        }
        if (report.previews.length > 0) add(out, 'h2', 'The previews')
        for (const preview of report.previews) {
            add(out, 'p', `Piece ${preview.index + 1}${preview.readable ? '' : '. This preview is not readable.'}`)
            const text = preview.parts.map((part) => (part.shown === 'text' ? part.text : `[${part.shown} from ${part.path}]`)).join('\n')
            add(out, 'pre', text)
        }
    } catch (error) {
        add(out, 'p', `Could not finish: ${error instanceof Error ? error.message : String(error)}`)
    }
}

form.addEventListener('submit', (event) => { event.preventDefault(); void run() })
const wanted = new URLSearchParams(location.hash.slice(1))
if (wanted.get('rpc')) rpc.value = wanted.get('rpc')!
if (wanted.get('lot')) { lot.value = wanted.get('lot')!; void run() }
