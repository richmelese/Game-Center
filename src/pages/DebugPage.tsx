import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { API_URL } from '@/lib/api';
import { isInSuperApp, requestTelebirrAuthToken, waitForSuperApp } from '@/lib/telebirr-bridge';

/**
 * Open at /#/debug inside the telebirr SuperApp to see what the host app provides
 * (bridge objects, user agent, cookie support). Shows no secrets or user data.
 */
export default function DebugPage() {
  const [rows, setRows] = useState<[string, string][]>([['status', 'checking…']]);

  useEffect(() => {
    (async () => {
      const atLoad = isInSuperApp();
      const afterWait = await waitForSuperApp(3000);

      // window properties a plain page does not have = what the host app injected
      const frame = document.createElement('iframe');
      frame.style.display = 'none';
      document.body.appendChild(frame);
      const baseline = new Set(Object.getOwnPropertyNames(frame.contentWindow ?? {}));
      frame.remove();
      const extra = Object.getOwnPropertyNames(window)
        .filter((k) => !baseline.has(k) && !k.startsWith('__') && !k.startsWith('$') && !/^(webpack|vite)/i.test(k))
        .sort();

      // does the API's session cookie survive? (expects 401 "Please log in" with no cookie)
      let cookieCheck = '';
      try {
        const r = await fetch(`${API_URL}/auth/me`, { credentials: 'include' });
        cookieCheck = `${r.status} ${r.ok ? '(logged in by cookie)' : '(no session cookie)'}`;
      } catch (e) {
        cookieCheck = `error: ${(e as Error).message}`;
      }

      const vln = (window as unknown as Record<string, unknown>).viewLayerNative;
      const describe = (o: unknown) =>
        o && typeof o === 'object'
          ? Object.keys(o as object).concat(Object.getOwnPropertyNames(Object.getPrototypeOf(o) ?? {})).filter((k) => k !== 'constructor').join(', ') || '(no keys)'
          : typeof o;

      setRows([
        ['telebirr host detected at load', String(atLoad)],
        ['telebirr host detected after 3s', String(afterWait)],
        ['window.ma', typeof window.ma],
        ['window.ma.native', typeof window.ma?.native],
        ['window.consumerapp', typeof window.consumerapp],
        ['viewLayerNative', describe(vln)],
        ['merchant app id built in', import.meta.env.VITE_TELEBIRR_MERCHANT_APP_ID ? 'yes' : 'NO'],
        ['user agent', navigator.userAgent],
        ['cookies enabled', String(navigator.cookieEnabled)],
        ['/auth/me', cookieCheck],
        ['injected window objects', extra.join(', ') || '(none)'],
        ['url', location.href],
      ]);
    })();
  }, []);

  const [tokenTest, setTokenTest] = useState('');
  async function testToken() {
    setTokenTest('asking telebirr…');
    try {
      const t = await requestTelebirrAuthToken();
      // never show the token itself, only whether one came back
      setTokenTest(t ? `OK: got a token (${t.length} characters)` : 'no token returned');
    } catch (e) {
      setTokenTest(`error: ${(e as Error).message}`);
    }
  }

  return (
    <AppShell title="Diagnostics">
      <div className="card mt-4 p-4">
        <button className="btn-primary w-full" onClick={testToken}>
          Test telebirr token
        </button>
        {tokenTest && <p className="mt-2 break-all text-xs text-slate-700">{tokenTest}</p>}
      </div>
      <div className="card mt-4 p-4">
        <dl className="space-y-3 text-xs">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt className="font-semibold text-slate-700">{k}</dt>
              <dd className="break-all text-slate-600">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </AppShell>
  );
}
