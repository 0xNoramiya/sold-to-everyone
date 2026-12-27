use anchor_lang::prelude::*;

use crate::PREVIEWS;

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// Commitments are stored. The previews are not drawn yet.
    Committed,
    /// The chain picked the previews.
    Drawn,
    /// The draw aged out of `SlotHashes`. This lot can never open.
    Void,
    /// Bidding is open, or the hammer has fallen.
    Open,
    /// The creator never handed over the key. The raise went to the refund vault.
    Defaulted,
}

/// One work for sale. This address is also the creator of the Meteora pool, and no
/// instruction in this program can hand that role to anyone else.
#[account]
#[derive(InitSpace)]
pub struct Lot {
    pub creator: Pubkey,
    /// Every payout goes to a token account of this wallet. Callers cannot choose it.
    pub payout: Pubkey,
    pub lot_id: u64,
    pub manifest_hash: [u8; 32],
    pub key_root: [u8; 32],
    pub cipher_root: [u8; 32],
    pub pieces: u16,
    pub piece_size: u32,
    /// The money this lot is sold for. Fixed at the start, because `reserve` means nothing without it.
    pub quote_mint: Pubkey,
    /// The bids, in the quote token's smallest unit, at which the hammer falls.
    pub reserve: u64,
    /// The part of the reserve that is paid to the creator. The rest seeds the pool.
    pub raise_percent: u8,
    pub grace_seconds: u32,
    pub commit_slot: u64,
    pub target_slot: u64,
    pub drawn: [u16; PREVIEWS],
    /// Bit `n` is set once the key of `drawn[n]` is public.
    pub opened: u16,
    pub preview_keys: [[u8; 32]; PREVIEWS],
    pub pool: Pubkey,
    pub config: Pubkey,
    pub base_mint: Pubkey,
    pub status: Status,
    pub key_published: bool,
    /// All zero until `key_published`.
    pub master_key: [u8; 32],
    pub refund_total: u64,
    pub refund_supply: u64,
    pub bump: u8,
}

impl Lot {
    pub const ALL_OPENED: u16 = (1 << PREVIEWS) - 1;
}
