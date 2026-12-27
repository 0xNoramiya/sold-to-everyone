// Generates src/generated from the IDL that `anchor idl build` wrote.
import { readFileSync } from 'node:fs'
import { rootNodeFromAnchor } from '@codama/nodes-from-anchor'
import { renderVisitor } from '@codama/renderers-js'
import { createFromRoot } from 'codama'

const idl = JSON.parse(readFileSync(new URL('../../idls/sold_to_everyone.json', import.meta.url), 'utf8'))

// Anchor lists Meteora's accounts too, because the program reads them. Their client is the SDK.
const own = new Set(['Lot'])
idl.accounts = idl.accounts.filter((account) => own.has(account.name))
const events = new Set(idl.events.map((event) => event.name))
const used = new Set([...own, ...events])
const reach = (node) => {
    if (Array.isArray(node)) return node.forEach(reach)
    if (!node || typeof node !== 'object') return
    if (node.defined && !used.has(node.defined.name)) {
        used.add(node.defined.name)
        reach(idl.types.find((type) => type.name === node.defined.name))
    }
    Object.values(node).forEach(reach)
}
reach(idl.instructions)
for (const name of [...used]) reach(idl.types.find((type) => type.name === name))
idl.types = idl.types.filter((type) => used.has(type.name))

const codama = createFromRoot(rootNodeFromAnchor(idl))
await codama.accept(
    renderVisitor(new URL('.', import.meta.url).pathname, {
        generatedFolder: 'src/generated',
        kitImportStrategy: 'rootOnly',
        importExtension: 'js',
        syncPackageJson: false,
    }),
)
