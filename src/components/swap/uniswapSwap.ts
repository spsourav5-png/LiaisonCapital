import { ethers } from 'ethers';
import {
  ERC20_ABI,
  ETHEREUM_CHAIN_ID,
  FACTORY_ABI,
  LIAISON_ADDRESS,
  LIAISON_TOKEN,
  POOL_ABI,
  POOL_ADDRESS,
  POOL_FEE,
  QUOTER_V2_ABI,
  QUOTER_V2_ADDRESS,
  READ_RPC_URLS,
  SWAP_DEADLINE_SECONDS,
  SWAP_ROUTER_02_ABI,
  SWAP_ROUTER_02_ADDRESS,
  UNISWAP_V3_FACTORY,
  USDT_ADDRESS,
  USDT_TOKEN,
  type SwapToken,
} from './swapConfig';

export type InjectedEthereum = ethers.Eip1193Provider & {
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

export type PoolSnapshot = {
  token0: string;
  token1: string;
  fee: number;
  liquidity: bigint;
  sqrtPriceX96: bigint;
  factory: string;
};

export type SwapQuote = {
  amountIn: bigint;
  amountOut: bigint;
  amountOutMin: bigint;
  sqrtPriceX96After: bigint;
  gasEstimate: bigint;
  priceImpactBps: number;
  executionRate: number;
  spotRate: number;
  tokenIn: SwapToken;
  tokenOut: SwapToken;
};

let cachedReadProvider: ethers.JsonRpcProvider | null = null;
let poolVerified = false;

export function getInjectedEthereum(): InjectedEthereum | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { ethereum?: InjectedEthereum }).ethereum;
}

export async function getReadProvider(): Promise<ethers.JsonRpcProvider> {
  if (cachedReadProvider) {
    try {
      await cachedReadProvider.getBlockNumber();
      return cachedReadProvider;
    } catch {
      cachedReadProvider = null;
    }
  }

  let lastError: unknown;
  for (const url of READ_RPC_URLS) {
    try {
      const provider = new ethers.JsonRpcProvider(url, ETHEREUM_CHAIN_ID, { staticNetwork: true });
      await provider.getBlockNumber();
      cachedReadProvider = provider;
      return provider;
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    lastError instanceof Error
      ? `Unable to reach an Ethereum RPC: ${lastError.message}`
      : 'Unable to reach an Ethereum RPC',
  );
}

export function tokenByAddress(address: string): SwapToken {
  const normalized = address.toLowerCase();
  if (normalized === USDT_ADDRESS.toLowerCase()) return USDT_TOKEN;
  if (normalized === LIAISON_ADDRESS.toLowerCase()) return LIAISON_TOKEN;
  throw new Error('Unsupported token');
}

export function parseTokenAmount(value: string, decimals: number): bigint | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '.') return null;
  if (!/^\d*\.?\d*$/.test(trimmed)) return null;
  try {
    return ethers.parseUnits(trimmed, decimals);
  } catch {
    return null;
  }
}

export function formatTokenAmount(amount: bigint, decimals: number, maxFrac = 6): string {
  const formatted = ethers.formatUnits(amount, decimals);
  const [whole, frac = ''] = formatted.split('.');
  if (!frac) return whole;
  const sliced = frac.slice(0, maxFrac).replace(/0+$/, '');
  return sliced ? `${whole}.${sliced}` : whole;
}

export function applySlippage(amountOut: bigint, slippageBps: number): bigint {
  if (slippageBps < 0 || slippageBps > 5000) {
    throw new Error('Slippage must be between 0% and 50%');
  }
  return (amountOut * BigInt(10_000 - slippageBps)) / 10_000n;
}

function checksumEqual(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export async function readPoolSnapshot(provider?: ethers.Provider): Promise<PoolSnapshot> {
  const readProvider = provider ?? (await getReadProvider());
  const pool = new ethers.Contract(POOL_ADDRESS, POOL_ABI, readProvider);
  const [token0, token1, fee, liquidity, slot0, factory] = await Promise.all([
    pool.token0() as Promise<string>,
    pool.token1() as Promise<string>,
    pool.fee() as Promise<bigint>,
    pool.liquidity() as Promise<bigint>,
    pool.slot0() as Promise<{ sqrtPriceX96: bigint }>,
    pool.factory() as Promise<string>,
  ]);

  return {
    token0,
    token1,
    fee: Number(fee),
    liquidity,
    sqrtPriceX96: slot0.sqrtPriceX96,
    factory,
  };
}

export async function verifyLiaisonPool(provider?: ethers.Provider): Promise<PoolSnapshot> {
  const readProvider = provider ?? (await getReadProvider());
  const snapshot = await readPoolSnapshot(readProvider);
  const tokens = [snapshot.token0.toLowerCase(), snapshot.token1.toLowerCase()].sort();
  const expected = [USDT_ADDRESS.toLowerCase(), LIAISON_ADDRESS.toLowerCase()].sort();

  if (tokens[0] !== expected[0] || tokens[1] !== expected[1]) {
    throw new Error('Configured pool tokens do not match USDT and Liaison');
  }
  if (snapshot.fee !== POOL_FEE) {
    throw new Error(`Configured pool fee is ${snapshot.fee}, expected ${POOL_FEE}`);
  }
  if (!checksumEqual(snapshot.factory, UNISWAP_V3_FACTORY)) {
    throw new Error('Configured pool is not a Uniswap V3 pool');
  }

  const factory = new ethers.Contract(UNISWAP_V3_FACTORY, FACTORY_ABI, readProvider);
  const factoryPool = (await factory.getPool(USDT_ADDRESS, LIAISON_ADDRESS, POOL_FEE)) as string;
  if (!checksumEqual(factoryPool, POOL_ADDRESS)) {
    throw new Error('Uniswap factory pool does not match the configured pool address');
  }

  poolVerified = true;
  return snapshot;
}

function spotAmountOut(amountIn: bigint, tokenIn: SwapToken, tokenOut: SwapToken, sqrtPriceX96: bigint): bigint {
  if (amountIn <= 0n || sqrtPriceX96 <= 0n) return 0n;
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  const tokenInIsToken0 = tokenIn.address.toLowerCase() < tokenOut.address.toLowerCase();
  if (tokenInIsToken0) {
    return (amountIn * priceX192) >> 192n;
  }
  return (amountIn << 192n) / priceX192;
}

function rateFromAmounts(amountIn: bigint, amountOut: bigint, tokenIn: SwapToken, tokenOut: SwapToken): number {
  const inn = Number(ethers.formatUnits(amountIn, tokenIn.decimals));
  const out = Number(ethers.formatUnits(amountOut, tokenOut.decimals));
  if (!inn) return 0;
  return out / inn;
}

export async function quoteExactInput(params: {
  tokenIn: SwapToken;
  tokenOut: SwapToken;
  amountIn: bigint;
  slippageBps: number;
}): Promise<SwapQuote> {
  const { tokenIn, tokenOut, amountIn, slippageBps } = params;
  if (amountIn <= 0n) {
    throw new Error('Enter an amount greater than zero');
  }

  const provider = await getReadProvider();
  if (!poolVerified) {
    await verifyLiaisonPool(provider);
  }

  const pool = await readPoolSnapshot(provider);
  if (pool.liquidity === 0n) {
    throw new Error('The Liaison/USDT pool has no active liquidity');
  }

  const quoter = new ethers.Contract(QUOTER_V2_ADDRESS, QUOTER_V2_ABI, provider);
  const quoted = (await quoter.quoteExactInputSingle.staticCall({
    tokenIn: tokenIn.address,
    tokenOut: tokenOut.address,
    amountIn,
    fee: POOL_FEE,
    sqrtPriceLimitX96: 0,
  })) as { amountOut: bigint; sqrtPriceX96After: bigint; gasEstimate: bigint };

  const amountOut = quoted.amountOut;
  if (amountOut <= 0n) {
    throw new Error('No quote available for this amount');
  }

  const spotOut = spotAmountOut(amountIn, tokenIn, tokenOut, pool.sqrtPriceX96);
  const feeAdjustedSpot = (spotOut * BigInt(1_000_000 - POOL_FEE)) / 1_000_000n;
  let priceImpactBps = 0;
  if (feeAdjustedSpot > 0n && amountOut < feeAdjustedSpot) {
    priceImpactBps = Number(((feeAdjustedSpot - amountOut) * 10_000n) / feeAdjustedSpot);
  }

  return {
    amountIn,
    amountOut,
    amountOutMin: applySlippage(amountOut, slippageBps),
    sqrtPriceX96After: quoted.sqrtPriceX96After,
    gasEstimate: quoted.gasEstimate,
    priceImpactBps,
    executionRate: rateFromAmounts(amountIn, amountOut, tokenIn, tokenOut),
    spotRate: rateFromAmounts(amountIn, spotOut, tokenIn, tokenOut),
    tokenIn,
    tokenOut,
  };
}

export async function readTokenBalance(token: SwapToken, owner: string): Promise<bigint> {
  const provider = await getReadProvider();
  const contract = new ethers.Contract(token.address, ERC20_ABI, provider);
  return (await contract.balanceOf(owner)) as bigint;
}

export async function readAllowance(token: SwapToken, owner: string, spender = SWAP_ROUTER_02_ADDRESS): Promise<bigint> {
  const provider = await getReadProvider();
  const contract = new ethers.Contract(token.address, ERC20_ABI, provider);
  return (await contract.allowance(owner, spender)) as bigint;
}

export async function readChainId(ethereum: InjectedEthereum): Promise<number> {
  const hex = (await ethereum.request({ method: 'eth_chainId' })) as string;
  return Number.parseInt(hex, 16);
}

export async function switchToMainnet(ethereum: InjectedEthereum): Promise<void> {
  await ethereum.request({
    method: 'wallet_switchEthereumChain',
    params: [{ chainId: '0x1' }],
  });
}

export async function connectInjectedWallet(ethereum: InjectedEthereum): Promise<string> {
  const accounts = (await ethereum.request({ method: 'eth_requestAccounts' })) as string[];
  if (!accounts?.[0]) {
    throw new Error('No wallet account returned');
  }
  return ethers.getAddress(accounts[0]);
}

function walletErrorMessage(err: unknown): string {
  const error = err as { code?: number | string; shortMessage?: string; reason?: string; message?: string };
  if (error?.code === 4001 || error?.code === 'ACTION_REJECTED') {
    return 'Request rejected in the wallet';
  }
  return error?.shortMessage || error?.reason || error?.message || 'Transaction failed';
}

async function waitForTx(provider: ethers.BrowserProvider, hash: string): Promise<ethers.TransactionReceipt> {
  const receipt = await provider.waitForTransaction(hash, 1, 180_000);
  if (!receipt) {
    throw new Error('Transaction was not confirmed');
  }
  if (receipt.status !== 1) {
    throw new Error('Transaction failed on-chain');
  }
  return receipt;
}

export async function ensureTokenApproval(params: {
  ethereum: InjectedEthereum;
  owner: string;
  token: SwapToken;
  amount: bigint;
  onStatus?: (message: string) => void;
}): Promise<string | null> {
  const { ethereum, owner, token, amount, onStatus } = params;
  const current = await readAllowance(token, owner);
  if (current >= amount) return null;

  const browserProvider = new ethers.BrowserProvider(ethereum, ETHEREUM_CHAIN_ID);
  const signer = await browserProvider.getSigner(owner);
  const contract = new ethers.Contract(token.address, ERC20_ABI, signer);
  const isUsdt = token.address.toLowerCase() === USDT_ADDRESS.toLowerCase();

  if (isUsdt && current > 0n) {
    onStatus?.('Resetting USDT allowance to 0…');
    try {
      const resetTx = await contract.approve(SWAP_ROUTER_02_ADDRESS, 0);
      await waitForTx(browserProvider, resetTx.hash);
    } catch (err) {
      throw new Error(walletErrorMessage(err), { cause: err });
    }
  }

  onStatus?.(`Approve ${token.symbol} in your wallet…`);
  try {
    const approveTx = await contract.approve(SWAP_ROUTER_02_ADDRESS, amount);
    await waitForTx(browserProvider, approveTx.hash);
    return approveTx.hash as string;
  } catch (err) {
    throw new Error(walletErrorMessage(err), { cause: err });
  }
}

export async function executeExactInputSwap(params: {
  ethereum: InjectedEthereum;
  owner: string;
  quote: SwapQuote;
}): Promise<string> {
  const { ethereum, owner, quote } = params;
  const browserProvider = new ethers.BrowserProvider(ethereum, ETHEREUM_CHAIN_ID);
  const signer = await browserProvider.getSigner(owner);
  const router = new ethers.Contract(SWAP_ROUTER_02_ADDRESS, SWAP_ROUTER_02_ABI, signer);

  const swapData = router.interface.encodeFunctionData('exactInputSingle', [
    {
      tokenIn: quote.tokenIn.address,
      tokenOut: quote.tokenOut.address,
      fee: POOL_FEE,
      recipient: owner,
      amountIn: quote.amountIn,
      amountOutMinimum: quote.amountOutMin,
      sqrtPriceLimitX96: 0,
    },
  ]);

  const deadline = BigInt(Math.floor(Date.now() / 1000) + SWAP_DEADLINE_SECONDS);

  try {
    const tx = await router.multicall(deadline, [swapData]);
    await waitForTx(browserProvider, tx.hash);
    return tx.hash as string;
  } catch (err) {
    throw new Error(walletErrorMessage(err), { cause: err });
  }
}

export function etherscanTxUrl(hash: string): string {
  return `https://etherscan.io/tx/${hash}`;
}

export function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
