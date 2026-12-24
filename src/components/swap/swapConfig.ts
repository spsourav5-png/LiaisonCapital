export const ETHEREUM_CHAIN_ID = 1;
export const ETHEREUM_CHAIN_ID_HEX = '0x1';

export const USDT_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
export const LIAISON_ADDRESS = '0x516bAE403576C04e182fB5d8255dc285b0361443';
export const POOL_ADDRESS = '0x07e365d7599f8c37581082abd2f111f7d322ad80';
export const UNISWAP_V3_FACTORY = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
export const QUOTER_V2_ADDRESS = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e';
export const SWAP_ROUTER_02_ADDRESS = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';

export const POOL_FEE = 10000; // 1%
export const DEFAULT_SLIPPAGE_BPS = 100; // 1.00%
export const SWAP_DEADLINE_SECONDS = 20 * 60;

export const USDT_LOGO =
  'https://raw.githubusercontent.com/uniswap/assets/master/blockchains/ethereum/assets/0xdAC17F958D2ee523a2206206994597C13D831ec7/logo.png';

/** Public RPCs used for quotes, balances, and allowances. Wallet providers are reserved for signing. */
export const READ_RPC_URLS = [
  'https://ethereum.publicnode.com',
  'https://cloudflare-eth.com',
  'https://1rpc.io/eth',
  'https://ethereum.drpc.org',
] as const;

export type SwapToken = {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  logoUrl?: string;
};

export const USDT_TOKEN: SwapToken = {
  address: USDT_ADDRESS,
  symbol: 'USDT',
  name: 'Tether USD',
  decimals: 6,
  logoUrl: USDT_LOGO,
};

export const LIAISON_TOKEN: SwapToken = {
  address: LIAISON_ADDRESS,
  symbol: 'Liaison',
  name: 'Liaison',
  decimals: 18,
};

export const POOL_ABI = [
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function liquidity() view returns (uint128)',
  'function factory() view returns (address)',
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
] as const;

export const ERC20_ABI = [
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
] as const;

export const FACTORY_ABI = [
  'function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)',
] as const;

export const QUOTER_V2_ABI = [
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
] as const;

export const SWAP_ROUTER_02_ABI = [
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
  'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)',
] as const;
