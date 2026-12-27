//! Everything that happens before the first bid, plus the key.

use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token};

use crate::{
    crypto::{self, SlotLookup},
    dynamic_bonding_curve::accounts::{PoolConfig, VirtualPool},
    errors::LotError,
    state::{Lot, Status},
    terms, DRAW_DELAY, HOUSE_SEED, LOT_SEED, PREVIEWS,
};

const SLOT_HASHES: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");
const HOUR: u32 = 60 * 60;
const DAY: u32 = 24 * HOUR;
/// Refunds are paid per token. If the raise were more than about 80 percent, whoever bought
/// first could come out ahead in a default, and a creator can always be first.
const MAX_RAISE_PERCENT: u8 = 75;

#[derive(AnchorSerialize, AnchorDeserialize)]
pub struct CreateLotArgs {
    pub lot_id: u64,
    pub payout: Pubkey,
    pub manifest_hash: [u8; 32],
    pub key_root: [u8; 32],
    pub cipher_root: [u8; 32],
    pub pieces: u16,
    pub piece_size: u32,
    pub quote_mint: Pubkey,
    pub reserve: u64,
    pub raise_percent: u8,
    pub grace_seconds: u32,
}

#[derive(Accounts)]
#[instruction(args: CreateLotArgs)]
pub struct CreateLot<'info> {
    pub creator: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + Lot::INIT_SPACE,
        seeds = [LOT_SEED, creator.key().as_ref(), &args.lot_id.to_le_bytes()],
        bump,
    )]
    pub lot: Box<Account<'info, Lot>>,
    pub system_program: Program<'info, System>,
}

pub fn create_lot(ctx: Context<CreateLot>, args: CreateLotArgs) -> Result<()> {
    require!((64..=512).contains(&args.pieces), LotError::BadPieceCount);
    require!(
        matches!(args.piece_size, 1024 | 4096 | 16384 | 65536),
        LotError::BadPieceSize
    );
    require!((HOUR..=30 * DAY).contains(&args.grace_seconds), LotError::BadGrace);
    require!(args.reserve > 0, LotError::BadReserve);
    require!((1..=MAX_RAISE_PERCENT).contains(&args.raise_percent), LotError::BadRaise);

    let commit_slot = Clock::get()?.slot;
    let target_slot = commit_slot.checked_add(DRAW_DELAY).ok_or(LotError::Overflow)?;
    ctx.accounts.lot.set_inner(Lot {
        creator: ctx.accounts.creator.key(),
        payout: args.payout,
        lot_id: args.lot_id,
        manifest_hash: args.manifest_hash,
        key_root: args.key_root,
        cipher_root: args.cipher_root,
        pieces: args.pieces,
        piece_size: args.piece_size,
        quote_mint: args.quote_mint,
        reserve: args.reserve,
        raise_percent: args.raise_percent,
        grace_seconds: args.grace_seconds,
        commit_slot,
        target_slot,
        drawn: [0; PREVIEWS],
        opened: 0,
        preview_keys: [[0; 32]; PREVIEWS],
        pool: Pubkey::default(),
        config: Pubkey::default(),
        base_mint: Pubkey::default(),
        status: Status::Committed,
        key_published: false,
        master_key: [0; 32],
        refund_total: 0,
        refund_supply: 0,
        bump: ctx.bumps.lot,
    });
    emit!(LotCreated { lot: ctx.accounts.lot.key(), creator: ctx.accounts.creator.key(), target_slot });
    Ok(())
}

#[derive(Accounts)]
pub struct DrawPreviews<'info> {
    #[account(mut)]
    pub lot: Box<Account<'info, Lot>>,
    /// CHECK: the address is fixed and the data is parsed by hand, because it is 20 KB.
    #[account(address = SLOT_HASHES)]
    pub slot_hashes: UncheckedAccount<'info>,
}

pub fn draw_previews(ctx: Context<DrawPreviews>) -> Result<()> {
    let lot_key = ctx.accounts.lot.key();
    let lot = &mut ctx.accounts.lot;
    require!(lot.status == Status::Committed, LotError::NotWaitingForDraw);

    let data = ctx.accounts.slot_hashes.try_borrow_data()?;
    match crypto::find_slot_hash(&data, lot.target_slot) {
        SlotLookup::TooEarly => return err!(LotError::DrawTooEarly),
        SlotLookup::Expired => {
            lot.status = Status::Void;
            emit!(LotVoided { lot: lot_key });
        }
        SlotLookup::Found { slot, hash } => {
            lot.drawn = crypto::draw(&hash, &lot_key, &lot.key_root, lot.pieces);
            lot.status = Status::Drawn;
            emit!(PreviewsDrawn { lot: lot_key, slot, slot_hash: hash, drawn: lot.drawn });
        }
    }
    Ok(())
}

#[derive(Accounts)]
pub struct OpenPreview<'info> {
    #[account(mut)]
    pub lot: Box<Account<'info, Lot>>,
}

pub fn open_preview(
    ctx: Context<OpenPreview>,
    index: u16,
    piece_key: [u8; 32],
    proof: Vec<[u8; 32]>,
) -> Result<()> {
    let lot = &mut ctx.accounts.lot;
    require!(lot.status == Status::Drawn, LotError::NotDrawn);
    let place = lot
        .drawn
        .iter()
        .position(|drawn| *drawn == index)
        .ok_or(LotError::PieceNotDrawn)?;
    require!(lot.opened & (1 << place) == 0, LotError::PreviewAlreadyOpen);
    require!(
        crypto::verify_proof(&lot.key_root, lot.pieces, index, &piece_key, &proof),
        LotError::WrongPieceKey
    );
    lot.preview_keys[place] = piece_key;
    lot.opened |= 1 << place;
    emit!(PreviewOpened { lot: ctx.accounts.lot.key(), index });
    Ok(())
}

#[derive(Accounts)]
pub struct OpenBidding<'info> {
    pub creator: Signer<'info>,
    #[account(mut, has_one = creator)]
    pub lot: Box<Account<'info, Lot>>,
    /// Anchor checks the owner (Meteora DBC) and the account type of both accounts.
    pub pool: AccountLoader<'info, VirtualPool>,
    pub config: AccountLoader<'info, PoolConfig>,
    /// `Account<Mint>` only accepts mints owned by the classic SPL Token program.
    #[account(address = lot.quote_mint @ LotError::WrongQuoteMint)]
    pub quote_mint: Box<Account<'info, Mint>>,
    /// CHECK: only its address matters. No instruction here can sign for it.
    #[account(seeds = [HOUSE_SEED], bump)]
    pub house: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

pub fn open_bidding(ctx: Context<OpenBidding>) -> Result<()> {
    let lot_key = ctx.accounts.lot.key();
    let lot = &mut ctx.accounts.lot;
    require!(lot.status == Status::Drawn, LotError::NotDrawn);
    require!(lot.opened == Lot::ALL_OPENED, LotError::PreviewsMissing);
    require!(!lot.key_published, LotError::KeyAlreadyPublished);

    let pool_account = ctx.accounts.pool.load()?;
    let pool = &pool_account.pool_state;
    require_keys_eq!(pool.creator, lot_key, LotError::PoolNotOwnedByLot);
    require_keys_eq!(pool.config, ctx.accounts.config.key(), LotError::PoolConfigMismatch);
    require!(
        pool.quote_reserve == 0 && pool.has_swap == 0 && pool.is_migrated == 0,
        LotError::PoolAlreadyTraded
    );

    let config = ctx.accounts.config.load()?;
    require_keys_eq!(config.quote_mint, lot.quote_mint, LotError::WrongQuoteMint);
    // Whoever can freeze the money can freeze the vault, and then no default ever goes through.
    require!(ctx.accounts.quote_mint.freeze_authority.is_none(), LotError::QuoteMintCanFreeze);
    terms::check(&config, lot, &ctx.accounts.house.key())?;

    lot.pool = ctx.accounts.pool.key();
    lot.config = ctx.accounts.config.key();
    lot.base_mint = pool.base_mint;
    lot.status = Status::Open;
    emit!(BiddingOpened { lot: lot_key, pool: lot.pool, reserve: lot.reserve });
    Ok(())
}

#[derive(Accounts)]
pub struct PublishKey<'info> {
    #[account(mut)]
    pub lot: Box<Account<'info, Lot>>,
}

/// Works in every status. A lot that is void, unsold or in default can still be set free.
pub fn publish_key(ctx: Context<PublishKey>, master_key: [u8; 32]) -> Result<()> {
    let lot_key = ctx.accounts.lot.key();
    let lot = &mut ctx.accounts.lot;
    require!(!lot.key_published, LotError::KeyAlreadyPublished);
    require!(
        crypto::key_root(&lot_key, lot.pieces, &master_key) == lot.key_root,
        LotError::WrongMasterKey
    );
    lot.master_key = master_key;
    lot.key_published = true;
    emit!(KeyPublished { lot: lot_key, master_key });
    Ok(())
}

#[event]
pub struct LotCreated {
    pub lot: Pubkey,
    pub creator: Pubkey,
    pub target_slot: u64,
}

#[event]
pub struct PreviewsDrawn {
    pub lot: Pubkey,
    /// The chain forgets old slot hashes. With these two, anyone can repeat the draw later.
    pub slot: u64,
    pub slot_hash: [u8; 32],
    pub drawn: [u16; PREVIEWS],
}

#[event]
pub struct LotVoided {
    pub lot: Pubkey,
}

#[event]
pub struct PreviewOpened {
    pub lot: Pubkey,
    pub index: u16,
}

#[event]
pub struct BiddingOpened {
    pub lot: Pubkey,
    pub pool: Pubkey,
    pub reserve: u64,
}

#[event]
pub struct KeyPublished {
    pub lot: Pubkey,
    pub master_key: [u8; 32],
}
