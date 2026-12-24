import { useEffect, useState, type ReactNode } from 'react';
import { BrandMark } from './Icons';

interface NavItem {
  href: string;
  label: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const LIVE_NAV: NavGroup[] = [
  {
    label: 'Verification',
    items: [
      { href: '/', label: 'Circulation Verifier' },
      { href: '/signals.html', label: 'Supply Signals' },
    ],
  },
  {
    label: 'Tools',
    items: [
      { href: '/tools.html', label: 'All tools' },
      { href: '/payment-trace.html', label: 'Payment Trace' },
      { href: '/address-check.html', label: 'Address Check' },
      { href: '/statements.html', label: 'Yield Receipts' },
      { href: '/backing.html', label: 'Backing — Verify' },
    ],
  },
  {
    label: 'Share',
    items: [{ href: '/embed-demo.html', label: 'Embed badges' }],
  },
];

const STATIC_NAV: NavGroup[] = [
  {
    label: 'Static tools',
    items: [
      { href: './tools.html', label: 'All tools' },
      { href: './address-check.html', label: 'Address Check' },
      { href: './backing.html', label: 'Backing — Verify' },
      { href: './embed-demo.html', label: 'Embed badges' },
    ],
  },
];

function leafOf(path: string): string {
  return path.split(/[?#]/)[0]?.split('/').filter(Boolean).pop() ?? '';
}

/**
 * Shared app chrome: a quiet top bar with only the home brand, plus a left
 * sidebar holding every section/tool. On narrow screens the sidebar becomes
 * an off-canvas drawer; the top bar still has nothing on its right.
 */
export function AppShell({
  children,
  className,
  staticMode = false,
  onHome,
  homeHref = '/',
}: {
  children: ReactNode;
  className?: string;
  staticMode?: boolean;
  onHome?: () => void;
  homeHref?: string;
}) {
  const [navOpen, setNavOpen] = useState(false);
  const groups = staticMode ? STATIC_NAV : LIVE_NAV;

  useEffect(() => {
    if (!navOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNavOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [navOpen]);

  const currentLeaf =
    typeof window === 'undefined' ? '' : window.location.pathname.split('/').filter(Boolean).pop() ?? '';
  const current = currentLeaf === '' || currentLeaf === 'index.html' ? (staticMode ? 'tools.html' : '') : currentLeaf;

  const brand = (
    <>
      <BrandMark size={30} />
      <span className="app-home-copy">
        <span className="app-home-name">Circulation Verifier</span>
        <span className="app-home-tagline">Independent Kinesis checks</span>
      </span>
    </>
  );

  return (
    <div className={`app-shell${className ? ` ${className}` : ''}`}>
      <a className="app-skip-link" href="#app-content">
        Skip to content
      </a>
      <header className="app-topbar">
        <div className="app-topbar-inner">
          {onHome ? (
            <button type="button" className="app-home" onClick={onHome} aria-label="Circulation Verifier — home">
              {brand}
            </button>
          ) : (
            <a className="app-home" href={homeHref} aria-label="Circulation Verifier — home">
              {brand}
            </a>
          )}
          <button
            type="button"
            className="app-nav-toggle"
            aria-label={navOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={navOpen}
            aria-controls="app-sidebar"
            onClick={() => setNavOpen((open) => !open)}
          >
            <span aria-hidden="true" />
            <span aria-hidden="true" />
            <span aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="app-frame">
        {navOpen ? <button type="button" className="app-sidebar-backdrop" aria-label="Close navigation" onClick={() => setNavOpen(false)} /> : null}
        <aside id="app-sidebar" className={`app-sidebar${navOpen ? ' is-open' : ''}`}>
          <div className="app-sidebar-head">
            <span className="app-sidebar-eyebrow">Explore</span>
            <button type="button" className="app-sidebar-close" aria-label="Close navigation" onClick={() => setNavOpen(false)}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <nav className="app-nav" aria-label="Primary navigation">
            {groups.map((group) => (
              <div className="app-nav-group" key={group.label}>
                <p className="app-nav-label">{group.label}</p>
                <ul>
                  {group.items.map((item) => {
                    const leaf = leafOf(item.href);
                    const target = leaf === '' ? (staticMode ? 'tools.html' : '') : leaf;
                    const active = current === target;
                    return (
                      <li key={item.href}>
                        <a
                          className={`app-nav-link${active ? ' is-active' : ''}`}
                          href={item.href}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setNavOpen(false)}
                        >
                          {item.label}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <div className="app-sidebar-meta">
            <span className="app-side-status">
              <span className="app-status-dot" aria-hidden="true" />
              Kinesis mainnet · Read-only
            </span>
            <span>Not affiliated with or endorsed by Kinesis.</span>
          </div>
        </aside>
        <div id="app-content" className="app-content" tabIndex={-1}>
          {children}
        </div>
      </div>
    </div>
  );
}
