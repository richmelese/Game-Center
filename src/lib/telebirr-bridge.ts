/**
 * telebirr SuperApp mini-app bridge.
 * Inside the SuperApp the page asks the host app for an auth token, which the backend
 * exchanges for the customer's identity (POST /auth/telebirr). Outside the SuperApp
 * (normal browser) this resolves to null and the customer logs in with a phone OTP.
 *
 * Two hosts are supported:
 * - Macle (DSL) mini app package — what Guba Game Center ships as. The page runs from
 *   file:// with a "hwminiapp" user agent and calls
 *   `window.ma.native('getMiniAppToken', { appId: <merchant app id> })` → `{ token }`
 *   (telebirr Mini App Development Guide, "MiniAPP Get Access Token").
 * - H5 page opened by the SuperApp: `window.consumerapp.evaluate(js_fun_h5GetAccessToken)`.
 */
type MaNative = (name: string, params?: Record<string, unknown>) => Promise<{ token?: string } | null>;

declare global {
  interface Window {
    consumerapp?: { evaluate: (payload: string) => void };
    handleinitDataCallback?: (data: string) => void;
    ma?: { native?: MaNative };
  }
}

/** The Macle mini app container identifies itself in the user agent. */
const isMiniAppUserAgent = () => typeof navigator !== 'undefined' && /hwminiapp/i.test(navigator.userAgent);

export const isInSuperApp = () =>
  typeof window !== 'undefined' && (!!window.consumerapp || !!window.ma?.native || isMiniAppUserAgent());

/**
 * The SuperApp may inject `window.consumerapp` a moment after the page starts, so a
 * check at first render can wrongly say "normal browser". Waits up to `timeoutMs`.
 */
let detection: Promise<boolean> | null = null;
export function waitForSuperApp(timeoutMs = 2000): Promise<boolean> {
  if (isInSuperApp()) return Promise.resolve(true);
  // only the first call waits; later ones reuse its answer
  return (detection ??= new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (isInSuperApp() || Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        resolve(isInSuperApp());
      }
    }, 100);
  }));
}

/** Resolves with `get()`'s value once it is truthy, or null after `timeoutMs`. */
function waitFor<T>(get: () => T | null | undefined, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const v = get();
      if (v) return resolve(v);
      if (Date.now() - started >= timeoutMs) return resolve(null);
      setTimeout(tick, 100);
    };
    tick();
  });
}

/**
 * Gets the user's telebirr access token from the host app. Throws with a readable reason
 * when the host app refuses, so the login screen can show why.
 */
export async function requestTelebirrAuthToken(timeoutMs = 8000): Promise<string | null> {
  if (!isInSuperApp()) return null;

  // Macle mini app: window.ma.native('getMiniAppToken'), keyed by the MERCHANT app id.
  const native = await waitFor(() => window.ma?.native, window.consumerapp ? 0 : 3000);
  if (native) {
    const appId = import.meta.env.VITE_TELEBIRR_MERCHANT_APP_ID;
    if (!appId) throw new Error('This build has no VITE_TELEBIRR_MERCHANT_APP_ID');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const resp = await Promise.race([
        native.call(window.ma, 'getMiniAppToken', { appId }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('telebirr did not answer in time')), timeoutMs);
        }),
      ]);
      return resp?.token ?? null;
    } catch (e) {
      const reason = e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
      throw new Error(`telebirr getMiniAppToken failed: ${reason}`);
    } finally {
      clearTimeout(timer);
    }
  }

  // H5 page in the SuperApp: consumerapp bridge, keyed by the mini app id.
  if (!window.consumerapp) throw new Error('telebirr sign-in is not available here (no window.ma or consumerapp)');
  const appId = import.meta.env.VITE_TELEBIRR_MINIAPP_ID;
  if (!appId) return null;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    window.handleinitDataCallback = (data: string) => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(data);
        resolve(parsed?.token ?? parsed?.authToken ?? null);
      } catch {
        resolve(typeof data === 'string' && data ? data : null);
      }
    };
    window.consumerapp!.evaluate(
      JSON.stringify({
        functionName: 'js_fun_h5GetAccessToken',
        params: { appid: appId, functionCallBackName: 'handleinitDataCallback' },
      }),
    );
  });
}

/**
 * telebirr SuperApp native in-app payment bridge (trade_type InApp).
 *
 * NOT YET WIRED: unlike requestTelebirrAuthToken above, no reference implementation for
 * the native pay call exists yet — the bridge function name and its parameter shape are
 * both unconfirmed. This throws until it's filled in from telebirr's native payment SDK
 * docs; callers should catch it and fall back to the web H5 checkout, which is confirmed
 * working end to end against telebirr's sandbox.
 */
export function payWithTelebirrNative(_nativeRawRequest: string): Promise<void> {
  return Promise.reject(
    new Error(
      'payWithTelebirrNative is not implemented — needs the SuperApp native pay bridge function name and parameters from telebirr’s SDK docs',
    ),
  );
}
