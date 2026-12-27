//! What happens when the creator never hands over the key.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, Token, TokenAccount, Transfer};

use super::money::*;
use crate::{
    errors::LotError,
    state::{Lot, Status},
    LOT_SEED, REFUND_SEED,
};

#[derive(Accounts)]
pub struct DeclareDefault<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub lot: Box<Account<'info, Lot>>,
    #[account(
        init,
        payer = payer,
        seeds = [REFUND_SEED, lot.key().as_ref()],
        bump,
        token::mint = refund_mint,
        token::authority = lot,
    )]
    pub refund_vault: Box<Account<'info, TokenAccount>>,
    /// The quote mint again. Anchor can only create the vault from a field of this struct.
    #[account(address = lot.quote_mint @ LotError::WrongQuoteMint)]
    pub refund_mint: Box<Account<'info, Mint>>,
    pub curve: Curve<'info>,
    pub base: BaseSide<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn declare_default(ctx: Context<DeclareDefault>) -> Result<()> {
    let accounts = ctx.accounts;
    let lot = &accounts.lot;
    require!(lot.status == Status::Open, LotError::NotOpen);
    require!(!lot.key_published, LotError::KeyAlreadyPublished);
    accounts.curve.check(lot)?;
    require_keys_eq!(accounts.base.base_mint.key(), lot.base_mint, LotError::PoolNotOwnedByLot);
    require!(accounts.curve.is_complete(lot)?, LotError::ReserveNotMet);

    let hammer_time = accounts.curve.pool.load()?.pool_state.finish_curve_timestamp;
    let deadline = hammer_time
        .checked_add(u64::from(lot.grace_seconds))
        .ok_or(LotError::Overflow)?;
    let now = u64::try_from(Clock::get()?.unix_timestamp).map_err(|_| LotError::Overflow)?;
    require!(now > deadline, LotError::GraceNotOver);

    let vault = accounts.refund_vault.to_account_info();
    accounts.curve.withdraw_raise(lot, vault.clone())?;
    accounts.curve.withdraw_fees(lot, &accounts.base, vault)?;
    accounts.refund_vault.reload()?;

    // The rate is fixed now, over the whole supply. Tokens sitting in the pool count too:
    // anyone can buy them there and bring them here, and the vault must still add up.
    let lot = &mut accounts.lot;
    lot.refund_total = accounts.refund_vault.amount;
    lot.refund_supply = accounts.base.base_mint.supply;
    lot.status = Status::Defaulted;
    emit!(DefaultDeclared {
        lot: lot.key(),
        refund_total: lot.refund_total,
        refund_supply: lot.refund_supply,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct ClaimRefund<'info> {
    pub holder: Signer<'info>,
    pub lot: Box<Account<'info, Lot>>,
    #[account(mut, address = lot.base_mint)]
    pub base_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = base_mint, token::authority = holder)]
    pub holder_base: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = lot.quote_mint, token::authority = holder)]
    pub holder_quote: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [REFUND_SEED, lot.key().as_ref()], bump)]
    pub refund_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn claim_refund(ctx: Context<ClaimRefund>, amount: u64) -> Result<()> {
    let accounts = ctx.accounts;
    let lot = &accounts.lot;
    require!(lot.status == Status::Defaulted, LotError::NotDefaulted);

    // Rounds down, in the vault's favour.
    let refund = u128::from(lot.refund_total)
        .checked_mul(u128::from(amount))
        .and_then(|value| value.checked_div(u128::from(lot.refund_supply)))
        .and_then(|value| u64::try_from(value).ok())
        .ok_or(LotError::Overflow)?;
    require!(refund > 0, LotError::RefundTooSmall);

    token::burn(
        CpiContext::new(
            accounts.token_program.key(),
            Burn {
                mint: accounts.base_mint.to_account_info(),
                from: accounts.holder_base.to_account_info(),
                authority: accounts.holder.to_account_info(),
            },
        ),
        amount,
    )?;

    let id = lot.lot_id.to_le_bytes();
    let seeds: &[&[u8]] = &[LOT_SEED, lot.creator.as_ref(), &id, &[lot.bump]];
    token::transfer(
        CpiContext::new_with_signer(
            accounts.token_program.key(),
            Transfer {
                from: accounts.refund_vault.to_account_info(),
                to: accounts.holder_quote.to_account_info(),
                authority: lot.to_account_info(),
            },
            &[seeds],
        ),
        refund,
    )?;
    emit!(RefundPaid { lot: lot.key(), holder: accounts.holder.key(), burned: amount, refund });
    Ok(())
}

#[event]
pub struct DefaultDeclared {
    pub lot: Pubkey,
    pub refund_total: u64,
    pub refund_supply: u64,
}

#[event]
pub struct RefundPaid {
    pub lot: Pubkey,
    pub holder: Pubkey,
    pub burned: u64,
    pub refund: u64,
}
