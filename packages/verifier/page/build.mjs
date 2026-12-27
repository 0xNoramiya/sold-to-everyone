/** Packs the page and everything it needs into one HTML file. */
import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const here = (path) => new URL(path, import.meta.url).pathname
const { outputFiles } = await build({ entryPoints: [here('main.ts')], bundle: true, format: 'esm', target: 'es2022', minify: true, write: false, legalComments: 'none', define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' } })
const script = outputFiles[0].text.replaceAll('</script', '<\\/script')
mkdirSync(here('../dist'), { recursive: true })
writeFileSync(here('../dist/verify.html'), readFileSync(here('index.html'), 'utf8').replace('/* script */', () => script))
console.log(`verify.html, ${(script.length / 1024).toFixed(0)} KiB`)
