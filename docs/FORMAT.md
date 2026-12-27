# The sealed format, version 1

Enough detail to write your own sealer or verifier. All integers are little-endian. `||` joins bytes. Text is UTF-8. `lot` is the 32 bytes of the Lot account's address.

## 1. Packing

Files become one stream:

```
"S2EPACK1" || u32(number of files) || file || file || ...
file = u16(length of path) || u64(length of data) || path || data
```

- Paths are relative, use `/`, and are in Unicode form NFC. Empty parts, `.`, `..`, backslashes, NUL and drive letters are refused.
- Files are sorted by the bytes of their path. Two files may not share a path.
- No times, owners or modes. The same files always give the same stream.

## 2. Splitting

A piece is 1,024, 4,096, 16,384 or 65,536 bytes. The sealer takes the smallest size that gives at most 512 pieces. There are at least 64. Every piece is full except the last, which holds what is left and is never empty.

So a stream is 64,513 bytes to 32 MiB.

## 3. Locking

`K` is 32 random bytes. For piece `i`:

```
k_i      = sha256("s2e:chunk:v1" || lot || u32(i) || K)
cipher_i = AES-256-GCM(key = k_i, nonce = 12 zero bytes, aad = lot || u32(i), piece_i)
```

`cipher_i` is the ciphertext followed by the 16 byte tag. A zero nonce is fine here because every key encrypts exactly one piece.

## 4. The two roots

Both use the same tree. For values `v_0 .. v_(N-1)`:

```
leaf_i  = sha256(0x00 || u32(i) || v_i)
padding = sha256(0x02), repeated until the row is a power of two long
parent  = sha256(0x01 || left || right)
```

`key_root` is the tree over the piece keys `k_i`. `cipher_root` is the tree over the encrypted pieces `cipher_i`.

A proof for piece `i` is the sibling at each level, from the leaf up. Its length is always log2 of the padded row.

## 5. The manifest

Public JSON, stored next to the pieces. The chain holds its sha256. It is written with sorted keys and no spaces, so it has one hash.

| Field | Meaning |
| --- | --- |
| `format` | `"s2e/1"` |
| `lot` | The lot's address |
| `title`, `author`, `description` | For people |
| `license` | What everyone may do with the work once it is free |
| `facts` | Free text, for example the commit that was sealed |
| `files` | `path`, `size`, and for pictures and sound a `media` entry, in stream order |
| `streamBytes`, `pieces`, `pieceSize` | Sizes |
| `keyRoot`, `cipherRoot` | Hex. Must equal the ones on the chain. |
| `parts` | Where the encrypted pieces are: `first`, `count`, `uri`, `sha256` |
| `name`, `symbol` | The coin's name, so the manifest doubles as token metadata |

When a git commit was sealed, `facts` has three entries: `commit` is its hash, `commit text` is the text that hashes to it, and `runnable files` lists the files with the executable bit. With those, the released files alone prove which commit they are. The verifier rebuilds git's tree hash from them and compares.

Once bidding is open, the coin's Metaplex metadata points at the manifest. That metadata cannot be changed.

A `uri` is `ar://<id>` for Arweave or a plain `https://` address. The hash decides whether the bytes are right, so it does not matter who serves them.

## 6. The draw

Ten pieces are opened before bidding, picked by the chain.

```
target = the slot of the commit + 8
seed   = sha256("s2e:draw:v1" || slot_hash || lot || key_root)
```

`slot_hash` is the entry in the `SlotHashes` sysvar with the smallest slot that is `target` or later. If the oldest entry is already past `target`, the draw is too late and the lot is void.

Blocks of `sha256(seed || u32(counter))`, with the counter from 0, are read two bytes at a time as a `u16`. Each is masked to the next power of two above `N` minus one. Numbers that are out of range or already drawn are thrown away. The first ten that remain are the previews.

The `PreviewsDrawn` event records the slot and its hash, so anybody can repeat this after the chain has forgotten it.

## 7. Pictures and sound

A slice of a JPEG shows nothing. The sealer therefore stores pictures as uncompressed TIFF in tiles of 64 by 64 pixels, and sound as 16 bit WAV. Ordinary programs open both. A `media` entry says how to show a slice:

- `{ kind: "tiles", width, height, tile, dataOffset }`
- `{ kind: "pcm16", rate, channels, dataOffset }`

If less than half of a drawn piece can be shown, the site says "this preview is not readable".

## 8. Opening it

Read `master_key` from the Lot account. Check that it gives `key_root`. Download the pieces, check `cipher_root`, decrypt, join, unpack.
