//! The house terms. `open_bidding` runs a Meteora config through this list, so a creator
//! cannot open a lot on terms the room does not know about.

use anchor_lang::prelude::*;

use crate::{dynamic_bonding_curve::accounts::PoolConfig, errors::LotError, state::Lot};

/// 1 percent, over Meteora's denominator of 1e9.
const BID_FEE_NUMERATOR: u64 = 10_000_000;
const POOL_FEE_BPS: u16 = 100;
const QUOTE_TOKEN_ONLY: u8 = 0;
const DAMM_V2: u8 = 1;
const SPL_TOKEN: u8 = 0;
const CUSTOMIZABLE: u8 = 6;
const IMMUTABLE: u8 = 1;
const FLAT_SCHEDULE: u8 = 0;

/// `1.4 * 1.4 = 1.96`, so the last price is less than twice the first.
const MAX_SQRT_PRICE_RISE_PERCENT: u128 = 140;
/// Every lot has a billion tokens. With a handful, a bid could be too small to buy even one.
const TOKEN_DECIMALS: u8 = 6;
const TOKEN_SUPPLY: u64 = 1_000_000_000 * 10u64.pow(TOKEN_DECIMALS as u32);
/// Tokens that are neither sold nor pooled would water down refunds.
const MIN_SUPPLY_IN_PLAY_PERCENT: u128 = 99;

pub fn check(config: &PoolConfig, lot: &Lot, house: &Pubkey) -> Result<()> {
    require_keys_eq!(config.fee_claimer, *house, LotError::TermsFeeClaimer);
    require_keys_eq!(config.leftover_receiver, *house, LotError::TermsLeftoverReceiver);

    let base_fee = &config.pool_fees.base_fee;
    require!(
        base_fee.cliff_fee_numerator == BID_FEE_NUMERATOR
            && base_fee.base_fee_mode == FLAT_SCHEDULE
            && base_fee.first_factor == 0
            && base_fee.second_factor == 0
            && base_fee.third_factor == 0,
        LotError::TermsBidFee
    );
    require!(config.pool_fees.dynamic_fee.initialized == 0, LotError::TermsDynamicFee);
    require!(config.enable_first_swap_with_min_fee == 0, LotError::TermsFirstSwap);
    require!(config.pool_creation_fee == 0, LotError::TermsCreationFee);
    require!(
        config.transfer_fee_basis_points == 0 && config.transfer_fee_flag == 0,
        LotError::TermsTransferFee
    );
    require!(config.collect_fee_mode == QUOTE_TOKEN_ONLY, LotError::TermsCollectFeeMode);
    require!(config.creator_trading_fee_percentage == 100, LotError::TermsCreatorTradingFee);

    require!(config.token_type == SPL_TOKEN, LotError::TermsTokenType);
    require!(config.token_update_authority == IMMUTABLE, LotError::TermsTokenAuthority);

    require!(config.migration_quote_threshold == lot.reserve, LotError::TermsReserve);
    require!(config.migration_fee_percentage == lot.raise_percent, LotError::TermsRaise);
    require!(config.creator_migration_fee_percentage == 100, LotError::TermsCreatorRaiseShare);

    require!(config.migration_option == DAMM_V2, LotError::TermsMigrationOption);
    require!(config.migration_fee_option == CUSTOMIZABLE, LotError::TermsMigrationFeeOption);
    require!(
        config.migrated_collect_fee_mode == QUOTE_TOKEN_ONLY
            && config.migrated_dynamic_fee == 0
            && config.migrated_pool_fee_bps == POOL_FEE_BPS
            && config.migrated_pool_base_fee_mode == FLAT_SCHEDULE
            && config.migrated_compounding_fee_bps == 0,
        LotError::TermsPoolFee
    );

    require!(
        config.creator_permanent_locked_liquidity_percentage == 100
            && config.creator_liquidity_percentage == 0
            && config.partner_permanent_locked_liquidity_percentage == 0
            && config.partner_liquidity_percentage == 0,
        LotError::TermsLiquidity
    );
    let creator_vesting = &config.creator_liquidity_vesting_info;
    let partner_vesting = &config.partner_liquidity_vesting_info;
    require!(
        creator_vesting.is_initialized == 0
            && creator_vesting.vesting_percentage == 0
            && partner_vesting.is_initialized == 0
            && partner_vesting.vesting_percentage == 0,
        LotError::TermsLiquidityVesting
    );
    let vesting = &config.locked_vesting_config;
    require!(
        vesting.amount_per_period == 0
            && vesting.number_of_period == 0
            && vesting.cliff_unlock_amount == 0,
        LotError::TermsVesting
    );

    // Square roots of prices are below 2^97, so these products fit in a u128.
    let (first_price, last_price) = (config.sqrt_start_price, config.migration_sqrt_price);
    require!(
        last_price * 100 <= first_price * MAX_SQRT_PRICE_RISE_PERCENT,
        LotError::TermsSteepCurve
    );
    // One segment from the first price to the last. With several, a creator could sell half
    // the tokens cheap and half dear, take the cheap half, and sell it back to the room.
    require!(config.curve[0].sqrt_price >= last_price, LotError::TermsCurveShape);

    require!(
        config.token_decimal == TOKEN_DECIMALS
            && config.pre_migration_token_supply == TOKEN_SUPPLY
            && config.post_migration_token_supply == TOKEN_SUPPLY,
        LotError::TermsSupply
    );
    let in_play = u128::from(config.swap_base_amount) + u128::from(config.migration_base_threshold);
    require!(
        config.fixed_token_supply_flag == 1
            && in_play * 100 >= u128::from(TOKEN_SUPPLY) * MIN_SUPPLY_IN_PLAY_PERCENT,
        LotError::TermsSupply
    );
    Ok(())
}
