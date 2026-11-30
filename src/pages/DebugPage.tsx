import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { API_URL } from '@/lib/api';
import { isInSuperApp, waitForSuperApp } from '@/lib/telebirr-bridge';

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

      setRows([
        ['consumerapp at load', String(atLoad)],
        ['consumerapp after 3s', String(afterWait)],
        ['mini-app id built in', import.meta.env.VITE_TELEBIRR_MINIAPP_ID ? 'yes' : 'NO'],
        ['user agent', navigator.userAgent],
        ['cookies enabled', String(navigator.cookieEnabled)],
        ['/auth/me', cookieCheck],
        ['injected window objects', extra.join(', ') || '(none)'],
        ['url', location.href],
      ]);
    })();
  }, []);

  return (
    <AppShell title="Diagnostics">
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
