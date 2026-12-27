import { TurboFactory } from '@ardrive/turbo-sdk'
import type { Bytes } from './bytes.js'
import { MAX_PART, type Storage } from './storage.js'

export const SANDBOX = {
    payment: 'https://payment.services.ar-io.dev',
    upload: 'https://upload.services.ar-io.dev',
}

/**
 * Stores bytes on Arweave through ArDrive Turbo, signed by a Solana key.
 *
 * `sandbox` is Turbo's test network. It deletes everything after about three days, so it is
 * only for rehearsals. A real lot needs `permanent`, which cannot be undone.
 */
export function turboStorage(options: { solanaSecretKeyBase58: string; network: 'sandbox' | 'permanent' }): Storage {
    const sandbox = options.network === 'sandbox'
    const turbo = TurboFactory.authenticated({
        privateKey: options.solanaSecretKeyBase58,
        token: 'solana',
        ...(sandbox && {
            gatewayUrl: 'https://api.devnet.solana.com',
            paymentServiceConfig: { url: SANDBOX.payment },
            uploadServiceConfig: { url: SANDBOX.upload },
        }),
    })
    return {
        name: sandbox ? 'Arweave test sandbox (deleted after about 3 days)' : 'Arweave (permanent)',
        async put(bytes: Bytes, contentType: string) {
            if (bytes.length > MAX_PART) throw new Error('Too large for a free upload')
            const { id } = await turbo.upload({
                data: bytes,
                dataItemOpts: { tags: [{ name: 'Content-Type', value: contentType }] },
            })
            return `ar://${id}`
        },
    }
}
