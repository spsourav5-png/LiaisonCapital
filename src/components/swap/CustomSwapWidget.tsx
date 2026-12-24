import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownUp, ExternalLink, Loader2, Settings, Wallet } from 'lucide-react';
import { ethers } from 'ethers';
import { useWeb3Modal, useWeb3ModalAccount, useWeb3ModalProvider } from '@web3modal/ethers/react';
import LiaisonLogo from '../LiaisonLogo';
import {
  DEFAULT_SLIPPAGE_BPS,
  ETHEREUM_CHAIN_ID,
  LIAISON_TOKEN,
  POOL_ADDRESS,
  USDT_TOKEN,
  type SwapToken,
} from './swapConfig';
import {
  connectInjectedWallet,
  etherscanTxUrl,
  ensureTokenApproval,
  executeExactInputSwap,
  formatTokenAmount,
  getInjectedEthereum,
  parseTokenAmount,
  quoteExactInput,
  readAllowance,
  readChainId,
  readTokenBalance,
  shortenAddress,
  switchToMainnet,
  verifyLiaisonPool,
  type InjectedEthereum,
  type SwapQuote,
} from './uniswapSwap';

type TxPhase = 'idle' | 'approving' | 'swapping' | 'success' | 'error';

const SLIPPAGE_PRESETS = [50, 100, 200];

function TokenBadge({ token }: { token: SwapToken }) {
  if (token.logoUrl) {
    return <img src={token.logoUrl} alt="" width={22} height={22} style={{ borderRadius: '50%' }} />;
  }
  return (
    <span style={{ width: 22, height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <LiaisonLogo size={22} />
    </span>
  );
}

export default function CustomSwapWidget() {
  const { open } = useWeb3Modal();
  const { address: modalAddress, isConnected: modalConnected } = useWeb3ModalAccount();
  const { walletProvider } = useWeb3ModalProvider();

  const [sellLiaison, setSellLiaison] = useState(false);
  const [amountIn, setAmountIn] = useState('');
  const [slippageBps, setSlippageBps] = useState(DEFAULT_SLIPPAGE_BPS);
  const [customSlippage, setCustomSlippage] = useState('1.00');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [poolReady, setPoolReady] = useState(false);
  const [poolError, setPoolError] = useState<string | null>(null);

  const [injectedAddress, setInjectedAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [usdtBalance, setUsdtBalance] = useState<bigint | null>(null);
  const [liaisonBalance, setLiaisonBalance] = useState<bigint | null>(null);
  const [allowance, setAllowance] = useState<bigint | null>(null);

  const [phase, setPhase] = useState<TxPhase>('idle');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);

  const tokenIn = sellLiaison ? LIAISON_TOKEN : USDT_TOKEN;
  const tokenOut = sellLiaison ? USDT_TOKEN : LIAISON_TOKEN;
  const account = injectedAddress || (modalConnected && modalAddress ? ethers.getAddress(modalAddress) : null);

  const getActiveProvider = useCallback((): InjectedEthereum | undefined => {
    const injected = getInjectedEthereum();
    if (injected) return injected;
    if (walletProvider && typeof walletProvider.request === 'function') {
      return walletProvider as InjectedEthereum;
    }
    return undefined;
  }, [walletProvider]);

  const refreshWalletState = useCallback(async () => {
    const provider = getActiveProvider();
    if (!provider) {
      setChainId(null);
      return;
    }

    try {
      const nextChainId = await readChainId(provider);
      setChainId(nextChainId);
    } catch {
      setChainId(null);
    }

    if (!account) {
      setUsdtBalance(null);
      setLiaisonBalance(null);
      setAllowance(null);
      return;
    }

    try {
      const [usdt, liaison, nextAllowance] = await Promise.all([
        readTokenBalance(USDT_TOKEN, account),
        readTokenBalance(LIAISON_TOKEN, account),
        readAllowance(tokenIn, account),
      ]);
      setUsdtBalance(usdt);
      setLiaisonBalance(liaison);
      setAllowance(nextAllowance);
    } catch (err) {
      console.error('Failed to refresh balances', err);
    }
  }, [account, getActiveProvider, tokenIn]);

  useEffect(() => {
    let cancelled = false;
    verifyLiaisonPool()
      .then(() => {
        if (!cancelled) {
          setPoolReady(true);
          setPoolError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setPoolReady(false);
          setPoolError(err instanceof Error ? err.message : 'Unable to verify the Uniswap pool');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const injected = getInjectedEthereum();
    if (!injected) return;

    const syncAccounts = async () => {
      try {
        const accounts = (await injected.request({ method: 'eth_accounts' })) as string[];
        setInjectedAddress(accounts?.[0] ? ethers.getAddress(accounts[0]) : null);
      } catch {
        setInjectedAddress(null);
      }
    };

    void syncAccounts();

    const onAccounts = (...args: unknown[]) => {
      const accounts = (args[0] as string[]) || [];
      setInjectedAddress(accounts[0] ? ethers.getAddress(accounts[0]) : null);
    };
    const onChain = () => {
      void refreshWalletState();
    };

    injected.on?.('accountsChanged', onAccounts);
    injected.on?.('chainChanged', onChain);
    return () => {
      injected.removeListener?.('accountsChanged', onAccounts);
      injected.removeListener?.('chainChanged', onChain);
    };
  }, [refreshWalletState]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshWalletState();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshWalletState]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const parsed = parseTokenAmount(amountIn, tokenIn.decimals);
      if (!parsed || parsed <= 0n || !poolReady) {
        if (!cancelled) {
          setQuote(null);
          setQuoteError(null);
          setQuoting(false);
        }
        return;
      }

      setQuoting(true);
      quoteExactInput({
        tokenIn,
        tokenOut,
        amountIn: parsed,
        slippageBps,
      })
        .then((nextQuote) => {
          if (!cancelled) {
            setQuote(nextQuote);
            setQuoteError(null);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setQuote(null);
            setQuoteError(err instanceof Error ? err.message : 'Quote failed');
          }
        })
        .finally(() => {
          if (!cancelled) setQuoting(false);
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [amountIn, poolReady, slippageBps, tokenIn, tokenOut]);

  const sellBalance = sellLiaison ? liaisonBalance : usdtBalance;
  const parsedAmount = parseTokenAmount(amountIn, tokenIn.decimals);
  const insufficientBalance = Boolean(account && parsedAmount && sellBalance !== null && parsedAmount > sellBalance);
  const needsApproval = Boolean(account && parsedAmount && allowance !== null && allowance < parsedAmount);
  const wrongChain = Boolean(account && chainId !== null && chainId !== ETHEREUM_CHAIN_ID);
  const busy = phase === 'approving' || phase === 'swapping';

  const buttonLabel = useMemo(() => {
    if (!account) return 'Connect Wallet';
    if (wrongChain) return 'Switch to Ethereum';
    if (!parsedAmount) return 'Enter an amount';
    if (insufficientBalance) return `Insufficient ${tokenIn.symbol}`;
    if (quoting) return 'Fetching quote…';
    if (!quote) return 'Quote unavailable';
    if (needsApproval) return `Approve ${tokenIn.symbol}`;
    return 'Swap';
  }, [account, wrongChain, parsedAmount, insufficientBalance, tokenIn.symbol, quoting, quote, needsApproval]);

  const handleConnect = async () => {
    setTxError(null);
    const injected = getInjectedEthereum();
    try {
      if (injected) {
        const address = await connectInjectedWallet(injected);
        setInjectedAddress(address);
        const nextChainId = await readChainId(injected);
        setChainId(nextChainId);
        return;
      }
      await open();
    } catch (err) {
      setTxError(err instanceof Error ? err.message : 'Unable to connect wallet');
    }
  };

  const handleSwitchChain = async () => {
    const provider = getActiveProvider();
    if (!provider) return;
    try {
      await switchToMainnet(provider);
      await refreshWalletState();
    } catch (err) {
      setTxError(err instanceof Error ? err.message : 'Please switch your wallet to Ethereum mainnet');
    }
  };

  const handleMax = () => {
    if (sellBalance === null) return;
    setAmountIn(formatTokenAmount(sellBalance, tokenIn.decimals, tokenIn.decimals));
  };

  const handleFlip = () => {
    setSellLiaison((prev) => !prev);
    setAmountIn(quote ? formatTokenAmount(quote.amountOut, tokenOut.decimals, 8) : '');
    setQuote(null);
    setPhase('idle');
    setTxHash(null);
    setTxError(null);
    setStatusMessage(null);
  };

  const handlePrimary = async () => {
    if (!account) {
      await handleConnect();
      return;
    }
    if (wrongChain) {
      await handleSwitchChain();
      return;
    }

    const provider = getActiveProvider();
    if (!provider || !quote || !parsedAmount) return;

    setTxError(null);
    setTxHash(null);

    try {
      const liveChainId = await readChainId(provider);
      setChainId(liveChainId);
      if (liveChainId !== ETHEREUM_CHAIN_ID) {
        throw new Error('Switch your wallet to Ethereum mainnet');
      }

      if (needsApproval) {
        setPhase('approving');
        await ensureTokenApproval({
          ethereum: provider,
          owner: account,
          token: tokenIn,
          amount: parsedAmount,
          onStatus: setStatusMessage,
        });
        await refreshWalletState();
      }

      setPhase('swapping');
      setStatusMessage('Confirm the swap in your wallet…');
      const hash = await executeExactInputSwap({
        ethereum: provider,
        owner: account,
        quote,
      });
      setTxHash(hash);
      setPhase('success');
      setStatusMessage('Swap confirmed');
      setAmountIn('');
      setQuote(null);
      await refreshWalletState();
    } catch (err) {
      setPhase('error');
      setStatusMessage(null);
      setTxError(err instanceof Error ? err.message : 'Swap failed');
    }
  };

  const applyCustomSlippage = (value: string) => {
    const cleaned = value.replace(/[^0-9.]/g, '');
    setCustomSlippage(cleaned);
    const pct = Number.parseFloat(cleaned);
    if (Number.isFinite(pct) && pct > 0 && pct <= 50) {
      setSlippageBps(Math.round(pct * 100));
    }
  };

  const priceImpactPct = quote ? quote.priceImpactBps / 100 : 0;
  const impactColor = priceImpactPct >= 15 ? '#f87171' : priceImpactPct >= 5 ? '#fbbf24' : 'white';

  return (
    <div
      className="liaison-swap-card"
      style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border-md)',
        borderRadius: '28px',
        padding: '24px',
        width: '100%',
        maxWidth: '440px',
        boxShadow: '0 24px 80px rgba(0, 0, 0, 0.7)',
        position: 'relative',
        zIndex: 1,
        backdropFilter: 'blur(20px)',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: 'white', letterSpacing: '-0.02em' }}>
            Institutional Swap
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700, letterSpacing: '0.04em' }}>
            USDT ↔ Liaison · Uniswap V3 1%
          </p>
        </div>
        <button
          type="button"
          className="btn-ghost"
          aria-label="Swap settings"
          onClick={() => setSettingsOpen((openSettings) => !openSettings)}
          style={{ padding: '8px', borderRadius: '12px', minWidth: 'auto', border: 'none', background: 'rgba(255,255,255,0.03)' }}
        >
          <Settings size={18} style={{ color: 'var(--text-secondary)' }} />
        </button>
      </div>

      {settingsOpen && (
        <div style={{ background: 'var(--bg-card-2)', border: '1px solid var(--border-md)', borderRadius: '16px', padding: '14px' }}>
          <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '10px', letterSpacing: '0.04em' }}>
            SLIPPAGE TOLERANCE
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {SLIPPAGE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setSlippageBps(preset);
                  setCustomSlippage((preset / 100).toFixed(2));
                }}
                className="slippage-badge"
                style={{
                  cursor: 'pointer',
                  background: slippageBps === preset ? 'rgba(212, 175, 55, 0.2)' : 'rgba(212, 175, 55, 0.1)',
                }}
              >
                {(preset / 100).toFixed(2)}%
              </button>
            ))}
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', marginLeft: 'auto' }}>
              <input
                value={customSlippage}
                onChange={(e) => applyCustomSlippage(e.target.value)}
                inputMode="decimal"
                aria-label="Custom slippage percent"
                style={{
                  width: '72px',
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid var(--border-md)',
                  borderRadius: '8px',
                  padding: '6px 8px',
                  color: 'white',
                  fontSize: '13px',
                  textAlign: 'right',
                }}
              />
              <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>%</span>
            </label>
          </div>
        </div>
      )}

      {poolError && (
        <div style={{ color: '#f87171', fontSize: '13px', fontWeight: 600 }}>{poolError}</div>
      )}

      <div className="swap-box">
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px', gap: '8px' }}>
          <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)' }}>You pay</span>
          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            Balance:{' '}
            {account && sellBalance !== null ? formatTokenAmount(sellBalance, tokenIn.decimals, 4) : '—'}
            {account && sellBalance !== null && (
              <button
                type="button"
                onClick={handleMax}
                style={{
                  marginLeft: '8px',
                  background: 'rgba(212, 175, 55, 0.12)',
                  border: 'none',
                  color: 'var(--gold-primary)',
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '2px 6px',
                  borderRadius: '4px',
                  cursor: 'pointer',
                }}
              >
                MAX
              </button>
            )}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <input
            className="swap-input"
            inputMode="decimal"
            placeholder="0.0"
            value={amountIn}
            onChange={(e) => {
              const val = e.target.value.replace(/[^0-9.]/g, '');
              if (val.split('.').length <= 2) setAmountIn(val);
            }}
            style={{ fontSize: '28px', fontWeight: 700, color: amountIn ? 'white' : 'var(--text-muted)', textAlign: 'left' }}
          />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-md)',
              borderRadius: '12px',
              padding: '8px 12px',
              color: 'white',
              whiteSpace: 'nowrap',
              fontWeight: 800,
            }}
          >
            <TokenBadge token={tokenIn} />
            {tokenIn.symbol}
          </div>
        </div>
      </div>

      <button type="button" className="flip-btn" onClick={handleFlip} aria-label="Switch swap direction">
        <ArrowDownUp size={18} />
      </button>

      <div className="swap-box">
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px', gap: '8px' }}>
          <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)' }}>You receive</span>
          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            Balance:{' '}
            {account && (sellLiaison ? usdtBalance : liaisonBalance) !== null
              ? formatTokenAmount((sellLiaison ? usdtBalance : liaisonBalance) as bigint, tokenOut.decimals, 4)
              : '—'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              flex: 1,
              fontSize: '28px',
              fontWeight: 700,
              color: quote ? 'white' : 'var(--text-muted)',
              minHeight: '36px',
              wordBreak: 'break-all',
            }}
          >
            {quoting ? '…' : quote ? formatTokenAmount(quote.amountOut, tokenOut.decimals, 6) : '0.0'}
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-md)',
              borderRadius: '12px',
              padding: '8px 12px',
              color: 'white',
              whiteSpace: 'nowrap',
              fontWeight: 800,
            }}
          >
            <TokenBadge token={tokenOut} />
            {tokenOut.symbol}
          </div>
        </div>
      </div>

      {(quote || quoteError || quoting) && (
        <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border)', borderRadius: '16px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {quoteError && <div style={{ color: '#f87171', fontSize: '13px', fontWeight: 600 }}>{quoteError}</div>}
          {quote && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Rate</span>
                <span style={{ color: 'white', fontWeight: 700, textAlign: 'right' }}>
                  1 {tokenIn.symbol} = {quote.executionRate.toFixed(6)} {tokenOut.symbol}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Price impact</span>
                <span style={{ color: impactColor, fontWeight: 700 }}>{priceImpactPct.toFixed(2)}%</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Minimum received</span>
                <span style={{ color: 'white', fontWeight: 700, textAlign: 'right' }}>
                  {formatTokenAmount(quote.amountOutMin, tokenOut.decimals, 6)} {tokenOut.symbol}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Slippage</span>
                <span style={{ color: 'white', fontWeight: 700 }}>{(slippageBps / 100).toFixed(2)}%</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Route</span>
                <span style={{ color: 'white', fontWeight: 700, textAlign: 'right' }}>Uniswap V3 1% pool</span>
              </div>
            </>
          )}
        </div>
      )}

      {account && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <Wallet size={14} /> {shortenAddress(account)}
          </span>
          <span className="network-badge">{wrongChain ? 'Wrong network' : 'Ethereum'}</span>
        </div>
      )}

      <button
        type="button"
        className="btn-primary"
        onClick={() => void handlePrimary()}
        disabled={busy || Boolean(account && !wrongChain && (!parsedAmount || insufficientBalance || quoting || !quote || !poolReady))}
        style={{
          width: '100%',
          padding: '16px',
          fontSize: '14px',
          opacity: busy ? 0.8 : 1,
          cursor: busy ? 'wait' : 'pointer',
        }}
      >
        {busy && <Loader2 size={16} className="animate-spin-slow" />}
        {busy ? (phase === 'approving' ? 'Approving…' : 'Swapping…') : buttonLabel}
      </button>

      {(statusMessage || txError || txHash) && (
        <div style={{ fontSize: '13px', lineHeight: 1.5 }}>
          {statusMessage && <div style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{statusMessage}</div>}
          {txError && <div style={{ color: '#f87171', fontWeight: 700 }}>{txError}</div>}
          {txHash && (
            <a
              href={etherscanTxUrl(txHash)}
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--gold-primary)', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              View on Etherscan <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      <div style={{ textAlign: 'center' }}>
        <a
          href={`https://etherscan.io/address/${POOL_ADDRESS}`}
          target="_blank"
          rel="noreferrer"
          style={{
            fontSize: '12px',
            color: 'var(--gold-primary)',
            textDecoration: 'none',
            fontWeight: 800,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            opacity: 0.7,
          }}
        >
          VIEW LIAISON / USDT POOL <ExternalLink size={12} />
        </a>
      </div>
    </div>
  );
}
