use anchor_lang::prelude::*;

/// Codes start at 7000, because Meteora uses 6000 and up for its own errors.
///
/// Every `Terms*` error names one house term, so a refused config says which rule it broke.
#[error_code(offset = 7000)]
pub enum LotError {
    #[msg("A lot has 64 to 512 pieces")]
    BadPieceCount,
    #[msg("Pieces are 1, 4, 16 or 64 KiB")]
    BadPieceSize,
    #[msg("The grace period is 1 hour to 30 days")]
    BadGrace,
    #[msg("The reserve cannot be zero")]
    BadReserve,
    #[msg("The raise is 1 to 75 percent of the reserve")]
    BadRaise,

    #[msg("This lot is not waiting for a draw")]
    NotWaitingForDraw,
    #[msg("The slot that decides the draw has not passed yet")]
    DrawTooEarly,
    #[msg("The previews have not been drawn")]
    NotDrawn,
    #[msg("That piece was not drawn")]
    PieceNotDrawn,
    #[msg("That preview is already open")]
    PreviewAlreadyOpen,
    #[msg("The key does not match the committed key root")]
    WrongPieceKey,
    #[msg("All ten previews must be open before bidding starts")]
    PreviewsMissing,

    #[msg("The pool does not belong to this lot")]
    PoolNotOwnedByLot,
    #[msg("The pool uses a different config")]
    PoolConfigMismatch,
    #[msg("Somebody already traded in this pool")]
    PoolAlreadyTraded,
    #[msg("The quote token does not match")]
    WrongQuoteMint,
    #[msg("Somebody can freeze this quote token, and with it every refund")]
    QuoteMintCanFreeze,

    #[msg("House terms: fees must be claimable only by the House")]
    TermsFeeClaimer,
    #[msg("House terms: leftover tokens must go to the House")]
    TermsLeftoverReceiver,
    #[msg("House terms: the bid fee is a flat 1 percent")]
    TermsBidFee,
    #[msg("House terms: no dynamic fee")]
    TermsDynamicFee,
    #[msg("House terms: no liquidity vesting")]
    TermsLiquidityVesting,
    #[msg("House terms: no token transfer fee")]
    TermsTransferFee,
    #[msg("House terms: fees are collected in the quote token")]
    TermsCollectFeeMode,
    #[msg("House terms: the pool migrates to DAMM v2")]
    TermsMigrationOption,
    #[msg("House terms: the lot token is a classic SPL token")]
    TermsTokenType,
    #[msg("House terms: all liquidity is the lot's, locked forever")]
    TermsLiquidity,
    #[msg("House terms: customizable migration fee option")]
    TermsMigrationFeeOption,
    #[msg("House terms: every trading fee belongs to the lot")]
    TermsCreatorTradingFee,
    #[msg("House terms: the token's metadata is immutable")]
    TermsTokenAuthority,
    #[msg("The raise percentage does not match the lot")]
    TermsRaise,
    #[msg("House terms: the whole raise belongs to the lot")]
    TermsCreatorRaiseShare,
    #[msg("The reserve does not match the lot")]
    TermsReserve,
    #[msg("House terms: no token vesting")]
    TermsVesting,
    #[msg("House terms: the pool fee after the sale is a flat 1 percent in the quote token")]
    TermsPoolFee,
    #[msg("House terms: no discount for the first bid")]
    TermsFirstSwap,
    #[msg("House terms: no pool creation fee")]
    TermsCreationFee,
    #[msg("House terms: the price may not double between the first bid and the last")]
    TermsSteepCurve,
    #[msg("House terms: the price rises in one even curve")]
    TermsCurveShape,
    #[msg("House terms: a billion tokens, all of them sold or pooled")]
    TermsSupply,

    #[msg("Bidding never opened on this lot")]
    NotOpen,
    #[msg("The key is already public")]
    KeyAlreadyPublished,
    #[msg("That is not the key that was committed")]
    WrongMasterKey,
    #[msg("No key, no money")]
    KeyNotPublished,
    #[msg("The reserve has not been met")]
    ReserveNotMet,
    #[msg("The creator still has time to publish the key")]
    GraceNotOver,
    #[msg("This lot went to refunds")]
    LotDefaulted,
    #[msg("This lot is not paying refunds")]
    NotDefaulted,
    #[msg("Too few tokens to be worth a refund")]
    RefundTooSmall,
    #[msg("Arithmetic overflow")]
    Overflow,
}
