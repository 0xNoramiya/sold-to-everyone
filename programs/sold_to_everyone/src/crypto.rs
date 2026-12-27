//! Piece keys, the Merkle tree over them, and the preview draw.
//! The same rules are implemented in `packages/sealer` and written down in `docs/FORMAT.md`.

use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;

use crate::PREVIEWS;

/// log2 of the largest tree (512 leaves), plus one slot for the root.
const LEVELS: usize = 10;

/// `k_i`. The lot address is mixed in, so one master key opens one lot.
pub fn piece_key(lot: &Pubkey, index: u32, master_key: &[u8; 32]) -> [u8; 32] {
    hashv(&[b"s2e:chunk:v1", lot.as_ref(), &index.to_le_bytes(), master_key]).to_bytes()
}

/// A leaf carries its own index, so a key cannot be shown under another number.
pub fn leaf(index: u32, value: &[u8; 32]) -> [u8; 32] {
    hashv(&[&[0], &index.to_le_bytes(), value]).to_bytes()
}

pub fn node(left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    hashv(&[&[1], left, right]).to_bytes()
}

pub fn padding_leaf() -> [u8; 32] {
    hashv(&[&[2]]).to_bytes()
}

/// Rebuilds the key root from the master key, one leaf at a time.
/// `stack[l]` holds a finished left subtree of height `l`, so memory stays fixed.
pub fn key_root(lot: &Pubkey, pieces: u16, master_key: &[u8; 32]) -> [u8; 32] {
    let pieces = u32::from(pieces);
    let width = pieces.next_power_of_two();
    let padding = padding_leaf();
    let mut stack = [[0u8; 32]; LEVELS];

    for index in 0..width {
        let mut hash = if index < pieces {
            leaf(index, &piece_key(lot, index, master_key))
        } else {
            padding
        };
        let mut level = 0;
        while (index >> level) & 1 == 1 {
            hash = node(&stack[level], &hash);
            level += 1;
        }
        stack[level] = hash;
    }
    stack[width.trailing_zeros() as usize]
}

/// Checks one leaf against a root. The proof must be exactly as tall as the tree.
pub fn verify_proof(
    root: &[u8; 32],
    pieces: u16,
    index: u16,
    value: &[u8; 32],
    proof: &[[u8; 32]],
) -> bool {
    let height = u32::from(pieces).next_power_of_two().trailing_zeros() as usize;
    if index >= pieces || proof.len() != height {
        return false;
    }
    let mut hash = leaf(u32::from(index), value);
    for (level, sibling) in proof.iter().enumerate() {
        hash = if (index >> level) & 1 == 1 {
            node(sibling, &hash)
        } else {
            node(&hash, sibling)
        };
    }
    hash == *root
}

pub enum SlotLookup {
    TooEarly,
    Expired,
    Found { slot: u64, hash: [u8; 32] },
}

/// Finds the hash of the smallest slot >= `target` in raw `SlotHashes` data.
///
/// The sysvar is a `u64` count, then `(u64 slot, [u8; 32] hash)` entries, newest first.
/// If even the oldest entry is past the target, an earlier match may already have dropped
/// off the end. Answering then would make the result depend on when somebody called, so
/// that case is `Expired`.
pub fn find_slot_hash(data: &[u8], target: u64) -> SlotLookup {
    const ENTRY: usize = 40;
    let Some((count, entries)) = data.split_first_chunk::<8>() else {
        return SlotLookup::TooEarly;
    };
    let count = (u64::from_le_bytes(*count) as usize).min(entries.len() / ENTRY);
    let slot_at = |i: usize| {
        let mut slot = [0u8; 8];
        slot.copy_from_slice(&entries[i * ENTRY..i * ENTRY + 8]);
        u64::from_le_bytes(slot)
    };
    if count == 0 || slot_at(0) < target {
        return SlotLookup::TooEarly;
    }
    if slot_at(count - 1) > target {
        return SlotLookup::Expired;
    }
    // Invariant: slot_at(low) >= target, and everything from `high` on is < target.
    let (mut low, mut high) = (0, count);
    while high - low > 1 {
        let middle = (low + high) / 2;
        if slot_at(middle) >= target {
            low = middle;
        } else {
            high = middle;
        }
    }
    let mut hash = [0u8; 32];
    hash.copy_from_slice(&entries[low * ENTRY + 8..(low + 1) * ENTRY]);
    SlotLookup::Found { slot: slot_at(low), hash }
}

/// Picks `PREVIEWS` distinct piece numbers. Values out of range are thrown away rather
/// than reduced, so every piece is equally likely.
pub fn draw(slot_hash: &[u8; 32], lot: &Pubkey, key_root: &[u8; 32], pieces: u16) -> [u16; PREVIEWS] {
    let seed = hashv(&[b"s2e:draw:v1", slot_hash, lot.as_ref(), key_root]).to_bytes();
    let mask = pieces.next_power_of_two() - 1;
    let mut drawn = [0u16; PREVIEWS];
    let mut found = 0;
    let mut counter = 0u32;
    loop {
        let block = hashv(&[&seed, &counter.to_le_bytes()]).to_bytes();
        for pair in block.chunks_exact(2) {
            let candidate = u16::from_le_bytes([pair[0], pair[1]]) & mask;
            if candidate < pieces && !drawn[..found].contains(&candidate) {
                drawn[found] = candidate;
                found += 1;
                if found == PREVIEWS {
                    return drawn;
                }
            }
        }
        counter += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slot_hashes(slots: &[u64]) -> Vec<u8> {
        let mut data = (slots.len() as u64).to_le_bytes().to_vec();
        for slot in slots {
            data.extend(slot.to_le_bytes());
            data.extend([*slot as u8; 32]);
        }
        data
    }

    #[test]
    fn finds_the_smallest_slot_at_or_after_the_target() {
        let data = slot_hashes(&[20, 18, 15, 14, 10]);
        for (target, expected) in [(10, 10), (11, 14), (14, 14), (15, 15), (16, 18), (19, 20), (20, 20)] {
            match find_slot_hash(&data, target) {
                SlotLookup::Found { slot, hash } => {
                    assert_eq!((slot, hash), (expected, [expected as u8; 32]), "target {target}");
                }
                _ => panic!("target {target} not found"),
            }
        }
        assert!(matches!(find_slot_hash(&data, 21), SlotLookup::TooEarly));
        assert!(matches!(find_slot_hash(&data, 9), SlotLookup::Expired));
        assert!(matches!(find_slot_hash(&[], 9), SlotLookup::TooEarly));
    }

    #[test]
    fn streamed_root_matches_a_plain_tree() {
        let lot = Pubkey::new_from_array([7; 32]);
        for pieces in [64u16, 65, 100, 127, 128, 300, 511, 512] {
            let master = [pieces as u8; 32];
            let mut row: Vec<[u8; 32]> = (0..u32::from(pieces))
                .map(|i| leaf(i, &piece_key(&lot, i, &master)))
                .collect();
            row.resize(usize::from(pieces).next_power_of_two(), padding_leaf());
            while row.len() > 1 {
                row = row.chunks(2).map(|pair| node(&pair[0], &pair[1])).collect();
            }
            assert_eq!(row[0], key_root(&lot, pieces, &master), "{pieces} pieces");
        }
    }

    #[test]
    fn draw_is_distinct_and_in_range() {
        for seed in 0..200u8 {
            for pieces in [64u16, 65, 200, 512] {
                let mut drawn = draw(&[seed; 32], &Pubkey::new_from_array([1; 32]), &[2; 32], pieces);
                drawn.sort();
                assert!(drawn.windows(2).all(|pair| pair[0] < pair[1]));
                assert!(drawn[PREVIEWS - 1] < pieces);
            }
        }
    }
}
