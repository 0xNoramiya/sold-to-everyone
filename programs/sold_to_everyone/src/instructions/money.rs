//! The three ways the creator is paid. All of them need the key to be public first, and
//! all of them pay the wallet named in the lot, whoever calls.

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    damm_v2::{self, program::CpAmm},
    dynamic_bonding_curve::{
        self,
        accounts::{PoolConfig, VirtualPool},
        program::DynamicBondingCurve,
    },
    errors::LotError,
    state::{Lot, Status},
    LOT_SEED,
};

/// Meteora's flag for "the pool creator is asking", as opposed to the fee claimer.
const AS_CREATOR: u8 = 1;

/// The Meteora accounts that every call on the bonding curve needs.
#[derive(Accounts)]
pub struct Curve<'info> {
    #[account(mut)]
    pub pool: AccountLoader<'info, VirtualPool>,
    pub config: AccountLoader<'info, PoolConfig>,
    pub quote_mint: Box<Account<'info, Mint>>,
    /// CHECK: Meteora checks that this is the pool's vault.
    #[account(mut)]
    pub quote_vault: UncheckedAccount<'info>,
    /// CHECK: Meteora checks this address.
    pub pool_authority: UncheckedAccount<'info>,
    /// CHECK: Meteora checks this address.
    pub event_authority: UncheckedAccount<'info>,
    pub dbc_program: Program<'info, DynamicBondingCurve>,
    pub token_program: Program<'info, Token>,
}

impl<'info> Curve<'info> {
    pub fn check(&self, lot: &Lot) -> Result<()> {
        require_keys_eq!(self.pool.key(), lot.pool, LotError::PoolNotOwnedByLot);
        require_keys_eq!(self.config.key(), lot.config, LotError::PoolConfigMismatch);
        require_keys_eq!(self.quote_mint.key(), lot.quote_mint, LotError::WrongQuoteMint);
        Ok(())
    }

    pub fn is_complete(&self, lot: &Lot) -> Result<bool> {
        Ok(self.pool.load()?.pool_state.quote_reserve >= lot.reserve)
    }

    pub fn withdraw_raise(&self, lot: &Account<'info, Lot>, to: AccountInfo<'info>) -> Result<()> {
        let accounts = dynamic_bonding_curve::cpi::accounts::WithdrawMigrationFee {
            pool_authority: self.pool_authority.to_account_info(),
            config: self.config.to_account_info(),
            virtual_pool: self.pool.to_account_info(),
            token_quote_account: to,
            quote_vault: self.quote_vault.to_account_info(),
            quote_mint: self.quote_mint.to_account_info(),
            sender: lot.to_account_info(),
            token_quote_program: self.token_program.to_account_info(),
            event_authority: self.event_authority.to_account_info(),
            program: self.dbc_program.to_account_info(),
        };
        let id = lot.lot_id.to_le_bytes();
        let seeds: &[&[u8]] = &[LOT_SEED, lot.creator.as_ref(), &id, &[lot.bump]];
        dynamic_bonding_curve::cpi::withdraw_migration_fee(
            CpiContext::new_with_signer(self.dbc_program.key(), accounts, &[seeds]),
            AS_CREATOR,
        )
    }

    /// Bid fees, and the surplus if somebody overshot the reserve.
    pub fn withdraw_fees(
        &self,
        lot: &Account<'info, Lot>,
        base: &BaseSide<'info>,
        to: AccountInfo<'info>,
    ) -> Result<()> {
        let id = lot.lot_id.to_le_bytes();
        let seeds: &[&[u8]] = &[LOT_SEED, lot.creator.as_ref(), &id, &[lot.bump]];

        let accounts = dynamic_bonding_curve::cpi::accounts::ClaimCreatorTradingFee {
            pool_authority: self.pool_authority.to_account_info(),
            pool: self.pool.to_account_info(),
            token_a_account: base.any_base_account.to_account_info(),
            token_b_account: to.clone(),
            base_vault: base.base_vault.to_account_info(),
            quote_vault: self.quote_vault.to_account_info(),
            base_mint: base.base_mint.to_account_info(),
            quote_mint: self.quote_mint.to_account_info(),
            creator: lot.to_account_info(),
            token_base_program: self.token_program.to_account_info(),
            token_quote_program: self.token_program.to_account_info(),
            event_authority: self.event_authority.to_account_info(),
            program: self.dbc_program.to_account_info(),
        };
        // Fees are only ever charged in the quote token, so ask for zero of the lot token.
        dynamic_bonding_curve::cpi::claim_creator_trading_fee(
            CpiContext::new_with_signer(self.dbc_program.key(), accounts, &[seeds]),
            0,
            u64::MAX,
        )?;

        let has_surplus = {
            let pool = self.pool.load()?;
            pool.pool_state.quote_reserve > lot.reserve
                && pool.pool_state.is_creator_withdraw_surplus == 0
        };
        if !has_surplus {
            return Ok(());
        }
        let accounts = dynamic_bonding_curve::cpi::accounts::CreatorWithdrawSurplus {
            pool_authority: self.pool_authority.to_account_info(),
            config: self.config.to_account_info(),
            virtual_pool: self.pool.to_account_info(),
            token_quote_account: to,
            quote_vault: self.quote_vault.to_account_info(),
            quote_mint: self.quote_mint.to_account_info(),
            creator: lot.to_account_info(),
            token_quote_program: self.token_program.to_account_info(),
            event_authority: self.event_authority.to_account_info(),
            program: self.dbc_program.to_account_info(),
        };
        dynamic_bonding_curve::cpi::creator_withdraw_surplus(CpiContext::new_with_signer(
            self.dbc_program.key(),
            accounts,
            &[seeds],
        ))
    }
}

/// Meteora wants the lot token's side of a fee claim too, even though it is always zero.
#[derive(Accounts)]
pub struct BaseSide<'info> {
    pub base_mint: Box<Account<'info, Mint>>,
    /// CHECK: Meteora checks that this is the pool's vault.
    #[account(mut)]
    pub base_vault: UncheckedAccount<'info>,
    /// Any account for the lot token. The program asks for zero tokens, so nothing lands here.
    #[account(mut, token::mint = base_mint)]
    pub any_base_account: Box<Account<'info, TokenAccount>>,
}

fn require_payable(lot: &Lot) -> Result<()> {
    require!(lot.status != Status::Defaulted, LotError::LotDefaulted);
    require!(lot.status == Status::Open, LotError::NotOpen);
    require!(lot.key_published, LotError::KeyNotPublished);
    Ok(())
}

#[derive(Accounts)]
pub struct CollectRaise<'info> {
    pub lot: Box<Account<'info, Lot>>,
    /// CHECK: the wallet named in the lot.
    #[account(address = lot.payout)]
    pub payout: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = curve.quote_mint,
        associated_token::authority = payout,
    )]
    pub payout_token: Box<Account<'info, TokenAccount>>,
    pub curve: Curve<'info>,
}

pub fn collect_raise(ctx: Context<CollectRaise>) -> Result<()> {
    let accounts = ctx.accounts;
    require_payable(&accounts.lot)?;
    accounts.curve.check(&accounts.lot)?;
    require!(accounts.curve.is_complete(&accounts.lot)?, LotError::ReserveNotMet);

    let before = accounts.payout_token.amount;
    accounts.curve.withdraw_raise(&accounts.lot, accounts.payout_token.to_account_info())?;
    emit_paid(&accounts.lot, Source::Raise, before, &mut accounts.payout_token)
}

#[derive(Accounts)]
pub struct CollectBidFees<'info> {
    pub lot: Box<Account<'info, Lot>>,
    /// CHECK: the wallet named in the lot.
    #[account(address = lot.payout)]
    pub payout: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = curve.quote_mint,
        associated_token::authority = payout,
    )]
    pub payout_token: Box<Account<'info, TokenAccount>>,
    pub curve: Curve<'info>,
    pub base: BaseSide<'info>,
}

pub fn collect_bid_fees(ctx: Context<CollectBidFees>) -> Result<()> {
    let accounts = ctx.accounts;
    require_payable(&accounts.lot)?;
    accounts.curve.check(&accounts.lot)?;

    let before = accounts.payout_token.amount;
    accounts.curve.withdraw_fees(
        &accounts.lot,
        &accounts.base,
        accounts.payout_token.to_account_info(),
    )?;
    emit_paid(&accounts.lot, Source::BidFees, before, &mut accounts.payout_token)
}

#[derive(Accounts)]
pub struct CollectPoolFees<'info> {
    pub lot: Box<Account<'info, Lot>>,
    /// CHECK: the wallet named in the lot.
    #[account(address = lot.payout)]
    pub payout: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = base_mint,
        associated_token::authority = payout,
    )]
    pub payout_base_token: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        associated_token::mint = quote_mint,
        associated_token::authority = payout,
    )]
    pub payout_token: Box<Account<'info, TokenAccount>>,
    #[account(address = lot.base_mint)]
    pub base_mint: Box<Account<'info, Mint>>,
    #[account(address = lot.quote_mint)]
    pub quote_mint: Box<Account<'info, Mint>>,
    /// CHECK: Meteora checks that the position belongs to this pool.
    pub damm_pool: UncheckedAccount<'info>,
    /// CHECK: Meteora checks that the NFT account matches the position and that its owner,
    /// the lot, signed.
    #[account(mut)]
    pub position: UncheckedAccount<'info>,
    /// CHECK: see `position`.
    pub position_nft_account: UncheckedAccount<'info>,
    /// CHECK: Meteora checks that this is the pool's vault.
    #[account(mut)]
    pub token_a_vault: UncheckedAccount<'info>,
    /// CHECK: Meteora checks that this is the pool's vault.
    #[account(mut)]
    pub token_b_vault: UncheckedAccount<'info>,
    /// CHECK: Meteora checks this address.
    pub damm_pool_authority: UncheckedAccount<'info>,
    /// CHECK: Meteora checks this address.
    pub damm_event_authority: UncheckedAccount<'info>,
    pub damm_program: Program<'info, CpAmm>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

pub fn collect_pool_fees(ctx: Context<CollectPoolFees>) -> Result<()> {
    let accounts = ctx.accounts;
    require_payable(&accounts.lot)?;

    let lot = &accounts.lot;
    let id = lot.lot_id.to_le_bytes();
    let seeds: &[&[u8]] = &[LOT_SEED, lot.creator.as_ref(), &id, &[lot.bump]];
    let cpi_accounts = damm_v2::cpi::accounts::ClaimPositionFee {
        pool_authority: accounts.damm_pool_authority.to_account_info(),
        pool: accounts.damm_pool.to_account_info(),
        position: accounts.position.to_account_info(),
        token_a_account: accounts.payout_base_token.to_account_info(),
        token_b_account: accounts.payout_token.to_account_info(),
        token_a_vault: accounts.token_a_vault.to_account_info(),
        token_b_vault: accounts.token_b_vault.to_account_info(),
        token_a_mint: accounts.base_mint.to_account_info(),
        token_b_mint: accounts.quote_mint.to_account_info(),
        position_nft_account: accounts.position_nft_account.to_account_info(),
        signer: lot.to_account_info(),
        token_a_program: accounts.token_program.to_account_info(),
        token_b_program: accounts.token_program.to_account_info(),
        event_authority: accounts.damm_event_authority.to_account_info(),
        program: accounts.damm_program.to_account_info(),
    };
    let before = accounts.payout_token.amount;
    damm_v2::cpi::claim_position_fee(CpiContext::new_with_signer(
        accounts.damm_program.key(),
        cpi_accounts,
        &[seeds],
    ))?;
    emit_paid(&accounts.lot, Source::PoolFees, before, &mut accounts.payout_token)
}

fn emit_paid<'info>(
    lot: &Account<'info, Lot>,
    source: Source,
    before: u64,
    token: &mut Account<'info, TokenAccount>,
) -> Result<()> {
    token.reload()?;
    let amount = token.amount.checked_sub(before).ok_or(LotError::Overflow)?;
    emit!(CreatorPaid { lot: lot.key(), source, amount });
    Ok(())
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Raise,
    BidFees,
    PoolFees,
}

#[event]
pub struct CreatorPaid {
    pub lot: Pubkey,
    pub source: Source,
    pub amount: u64,
}
