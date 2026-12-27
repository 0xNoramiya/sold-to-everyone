/** The one place that decides which chain everything talks to. */
export type ClusterName = 'localnet' | 'devnet' | 'mainnet'
export type Cluster = { name: ClusterName; rpcUrl: string; explorer: (kind: 'tx' | 'address', id: string) => string }

const PUBLIC_RPC: Record<ClusterName, string> = {
    localnet: 'http://127.0.0.1:8899',
    devnet: 'https://api.devnet.solana.com',
    mainnet: 'https://api.mainnet-beta.solana.com',
}

/** Mainnet is off. See `MAINNET.md` for what is missing before that flag makes sense. */
export function clusterOf(name: string, options: { rpcUrl?: string; allowMainnet?: boolean } = {}): Cluster {
    if (name !== 'localnet' && name !== 'devnet' && name !== 'mainnet') throw new Error(`Unknown cluster: ${name}`)
    if (name === 'mainnet' && options.allowMainnet !== true) {
        throw new Error('Mainnet is off. This program has no independent audit. See MAINNET.md.')
    }
    const rpcUrl = options.rpcUrl ?? PUBLIC_RPC[name]
    const suffix = { localnet: `?cluster=custom&customUrl=${encodeURIComponent(rpcUrl)}`, devnet: '?cluster=devnet', mainnet: '' }[name]
    return { name, rpcUrl, explorer: (kind, id) => `https://explorer.solana.com/${kind}/${id}${suffix}` }
}
