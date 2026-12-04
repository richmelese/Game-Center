/**
 * telebirr SuperApp mini-app bridge.
 * Inside the SuperApp the page asks the host app for an auth token, which the backend
 * exchanges for the customer's identity (POST /auth/telebirr). Outside the SuperApp
 * (normal browser) this resolves to null and the customer logs in with a phone OTP.
 *
 * Two hosts are supported:
 * - Macle (DSL) mini app package — what Guba Game Center ships as. The page runs from
 *   file:// with a "hwminiapp" user agent. index.html loads telebirr's js-sdk.min.js there,
 *   which creates `window.ma`; the page then calls
 *   `window.ma.native('getMiniAppToken', { appId: <merchant app id> })` → `{ token }`
 *   (developer portal, "MiniApp Integration with Supper APP > MiniAPP Get Access Token").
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
    // telebirr docs: appId is the MERCHANT app id ("your merchant appId").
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

  // H5 page opened by the SuperApp: consumerapp bridge, keyed by the MERCHANT app id
  // (telebirr docs, "H5 Integration with Supper APP > H5 Get Access Token", and their
  // autoLoginDemo). The docs page spells the key appId and the demo appid, so both are sent.
  if (!window.consumerapp)
    throw new Error(
      'telebirr sign-in is not available here (no window.ma or consumerapp). The SuperApp must open Game Center as an H5 web page (its https URL) for telebirr login to work.',
    );
  const appId = import.meta.env.VITE_TELEBIRR_MERCHANT_APP_ID;
  if (!appId) throw new Error('This build has no VITE_TELEBIRR_MERCHANT_APP_ID');
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    window.handleinitDataCallback = (data: string) => {
      clearTimeout(timer);
      try {
        // telebirr passes the access token itself (per its docs); some hosts wrap it in JSON
        const parsed = JSON.parse(data);
        if (parsed && typeof parsed === 'object') resolve(parsed.token ?? parsed.authToken ?? parsed.accessToken ?? parsed.access_token ?? null);
        else resolve(typeof data === 'string' && data ? data : null);
      } catch {
        resolve(typeof data === 'string' && data ? data : null);
      }
    };
    window.consumerapp!.evaluate(
      JSON.stringify({
        functionName: 'js_fun_h5GetAccessToken',
        params: { appId, appid: appId, functionCallBackName: 'handleinitDataCallback' },
      }),
    );
  });
}

/** The in-app pay bridge is not there (not in the mini app, or the SDK did not load). */
export class NativePayUnavailable extends Error {}

/**
 * telebirr in-app payment inside the mini app (trade_type InApp), per the developer portal,
 * "MiniApp Integration with Supper APP > Start Pay Order":
 *   window.ma.native("startPay", { rawRequest, bussinessType: "BuyGoods" }) → { resultCode }
 * resultCode "1" means paid. rawRequest comes from the backend (/payments/checkout, mode
 * inApp). Access is granted only by telebirr's server notification, so callers show the
 * order's status page afterwards whatever this returns.
 */
export async function payWithTelebirrNative(rawRequest: string): Promise<{ paid: boolean }> {
  const native = window.ma?.native;
  if (!native) throw new NativePayUnavailable('telebirr in-app payment is not available here');
  let res: { resultCode?: string | number } | null;
  try {
    res = (await native.call(window.ma, 'startPay', {
      rawRequest,
      bussinessType: 'BuyGoods', // spelled this way in telebirr's API
    })) as { resultCode?: string | number } | null;
  } catch (e) {
    const reason = e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
    throw new Error(`telebirr payment was not completed: ${reason}`);
  }
  return { paid: String(res?.resultCode) === '1' };
}
