import { useState } from 'react';
import { Settings, ExternalLink, Copy, Check } from 'lucide-react';

const LIAISON_TOKEN_ADDRESS = '0x516bAE403576C04e182fB5d8255dc285b0361443';

export default function CustomSwapWidget() {
  const [copied, setCopied] = useState(false);
  // Transit Finance Web Widget URL targeting Ethereum, default USDT -> LIA
  const transitWidgetUrl = 'https://swap.transit.finance/?inputChain=ETH&outputChain=ETH&inputCurrency=0xdAC17F958D2ee523a2206206994597C13D831ec7&outputCurrency=0x516bAE403576C04e182fB5d8255dc285b0361443';

  const markCopied = () => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(LIAISON_TOKEN_ADDRESS);
      markCopied();
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = LIAISON_TOKEN_ADDRESS;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copiedOk = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (copiedOk) markCopied();
    }
  };

  return (
    <div style={{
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
      gap: '20px'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: 'white', letterSpacing: '-0.02em' }}>Institutional Swap</h3>
        <button className="btn-ghost" style={{ padding: '8px', borderRadius: '12px', minWidth: 'auto', border: 'none', background: 'rgba(255,255,255,0.03)' }}>
          <Settings size={18} style={{ color: 'var(--text-secondary)' }} />
        </button>
      </div>

      <div
        role="note"
        style={{
          background: 'rgba(212, 175, 55, 0.06)',
          border: '1px solid var(--border-gold)',
          borderRadius: '16px',
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <p style={{
          margin: 0,
          fontSize: '13px',
          lineHeight: 1.5,
          color: 'var(--text-secondary)',
          fontWeight: 500,
        }}>
          The <strong style={{ color: 'white', fontWeight: 700 }}>"Import Custom Token"</strong> popup from Transit is normal.
          Check that the address shown is the Liaison token below. If it matches, tap <strong style={{ color: 'var(--gold-primary)', fontWeight: 700 }}>"Confirm Import"</strong> to continue.
        </p>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'wrap',
        }}>
          <code style={{
            flex: '1 1 180px',
            minWidth: 0,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Courier New", monospace',
            fontSize: '11px',
            lineHeight: 1.45,
            color: 'var(--gold-primary)',
            background: 'rgba(0, 0, 0, 0.35)',
            border: '1px solid var(--border-md)',
            borderRadius: '10px',
            padding: '8px 10px',
            wordBreak: 'break-all',
            letterSpacing: '0.01em',
          }}>
            {LIAISON_TOKEN_ADDRESS}
          </code>
          <button
            type="button"
            onClick={copyAddress}
            className="btn-ghost"
            aria-label={copied ? 'Address copied' : 'Copy Liaison token address'}
            style={{
              padding: '8px 12px',
              fontSize: '12px',
              fontWeight: 700,
              borderRadius: '10px',
              minWidth: 'auto',
              color: copied ? 'var(--gold-primary)' : 'var(--text-secondary)',
              borderColor: copied ? 'var(--border-gold)' : 'var(--border-md)',
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      <div style={{
        width: '100%',
        height: '600px',
        borderRadius: '20px',
        overflow: 'hidden',
        border: '1px solid rgba(255,255,255,0.05)',
        background: '#0d1117' // Default dark bg for better blending
      }}>
        <iframe
          src={transitWidgetUrl}
          width="100%"
          height="100%"
          style={{ border: 'none', minHeight: '600px' }}
          title="Transit Finance Widget"
          allow="clipboard-read; clipboard-write"
        />
      </div>

      <div style={{ textAlign: 'center' }}>
        <a href="https://app.uniswap.org/swap?chain=mainnet&inputCurrency=0xdAC17F958D2ee523a2206206994597C13D831ec7&outputCurrency=0x516bAE403576C04e182fB5d8255dc285b0361443&value=1&field=input" target="_blank" rel="noreferrer" style={{ fontSize: '12px', color: 'var(--gold-primary)', textDecoration: 'none', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', opacity: 0.6 }}>
          EXTERNAL LIQUIDITY PATH <ExternalLink size={12} />
        </a>
      </div>
    </div>
  );
}
