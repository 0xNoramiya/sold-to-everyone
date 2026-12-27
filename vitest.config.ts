import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const source = (path: string) => fileURLToPath(new URL(`./packages/${path}`, import.meta.url))

export default defineConfig({
    // Tests read the TypeScript sources, so a forgotten build cannot hide a change.
    resolve: {
        alias: [
            { find: '@sold-to-everyone/sealer/node', replacement: source('sealer/src/node.ts') },
            { find: '@sold-to-everyone/sealer', replacement: source('sealer/src/index.ts') },
            { find: '@sold-to-everyone/client', replacement: source('client/src/index.ts') },
            { find: '@sold-to-everyone/verifier', replacement: source('verifier/src/index.ts') },
        ],
    },
    test: { include: ['tests/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 60_000, maxWorkers: 4 },
})
