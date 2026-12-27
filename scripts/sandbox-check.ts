/** Sends 2,000 random bytes to Turbo's test sandbox and reads them back through a public gateway. */
import { fetchHttp, turboStorage, uploadSigner } from '@sold-to-everyone/sealer'

const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair
const data = crypto.getRandomValues(new Uint8Array(2_000))
const uri = await turboStorage({ signer: await uploadSigner(pair), network: 'sandbox' }).put(data, 'application/octet-stream')
const back = await fetchHttp(uri, (bytes) => Buffer.compare(bytes, data) === 0)
console.log(`${uri} came back whole, ${back.length} bytes`)
