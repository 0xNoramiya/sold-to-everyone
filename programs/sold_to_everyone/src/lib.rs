//! Sold to Everyone: things sold exactly once, to everyone.
//!
//! A creator commits to a sealed work. People bid on a Meteora bonding curve. When the
//! reserve is met, the only way to be paid is to publish the key, which frees the work.
//!
//! The whole escrow rests on one fact: the lot's address is the creator of the Meteora
//! pool, and nothing here can transfer that role away.

use anchor_lang::prelude::*;

pub mod crypto;
pub mod errors;
pub mod instructions;
pub mod state;
pub mod terms;

use instructions::*;

declare_id!("ATkEztJrUo2dMYDFUA72FdVPvNcsq5ffUUcQaG7fHYir");
declare_program!(dynamic_bonding_curve);
declare_program!(damm_v2);

/// Pieces opened before bidding starts.
pub const PREVIEWS: usize = 10;
/// Slots between the commitment and the slot that decides the draw.
pub const DRAW_DELAY: u64 = 8;

pub const HOUSE_SEED: &[u8] = b"house";
pub const LOT_SEED: &[u8] = b"lot";
pub const REFUND_SEED: &[u8] = b"refund";

#[program]
pub mod sold_to_everyone {
    use super::*;

    /// Creator: store the commitments and start the clock on the preview draw.
    pub fn create_lot(ctx: Context<CreateLot>, args: CreateLotArgs) -> Result<()> {
        instructions::create_lot(ctx, args)
    }

    /// Anyone: let the chain pick the previews, or void the lot if nobody asked in time.
    pub fn draw_previews(ctx: Context<DrawPreviews>) -> Result<()> {
        instructions::draw_previews(ctx)
    }

    /// Anyone with the key: open one drawn piece.
    pub fn open_preview(
        ctx: Context<OpenPreview>,
        index: u16,
        piece_key: [u8; 32],
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        instructions::open_preview(ctx, index, piece_key, proof)
    }

    /// Creator: check the Meteora pool against the house terms and open bidding.
    pub fn open_bidding(ctx: Context<OpenBidding>) -> Result<()> {
        instructions::open_bidding(ctx)
    }

    /// Anyone with the key: free the work.
    pub fn publish_key(ctx: Context<PublishKey>, master_key: [u8; 32]) -> Result<()> {
        instructions::publish_key(ctx, master_key)
    }

    /// Anyone: pay the raise to the creator. Needs the key and the reserve.
    pub fn collect_raise(ctx: Context<CollectRaise>) -> Result<()> {
        instructions::collect_raise(ctx)
    }

    /// Anyone: pay bidding fees and any surplus to the creator. Needs the key.
    pub fn collect_bid_fees(ctx: Context<CollectBidFees>) -> Result<()> {
        instructions::collect_bid_fees(ctx)
    }

    /// Anyone: pay trading fees earned after the sale to the creator. Needs the key.
    pub fn collect_pool_fees(ctx: Context<CollectPoolFees>) -> Result<()> {
        instructions::collect_pool_fees(ctx)
    }

    /// Anyone: the creator ran out of time, so the money goes to the refund vault.
    pub fn declare_default(ctx: Context<DeclareDefault>) -> Result<()> {
        instructions::declare_default(ctx)
    }

    /// Any holder: burn lot tokens for a share of the refund vault.
    pub fn claim_refund(ctx: Context<ClaimRefund>, amount: u64) -> Result<()> {
        instructions::claim_refund(ctx, amount)
    }
}
