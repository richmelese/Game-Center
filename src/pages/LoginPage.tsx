import { Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AppShell, ErrorNote, Spinner } from '@/components/AppShell';
import { JourneyProgress } from '@/components/JourneySteps';
import { api, setSessionToken, telebirrSignIn } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { isInSuperApp, waitForSuperApp } from '@/lib/telebirr-bridge';
import type { User } from '@/lib/types';

type Session = { user: User; accessToken?: string };

function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

export default function LoginPage() {
  const { signIn, user, ready } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = safeNext(searchParams.get('next'));

  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [stage, setStage] = useState<'phone' | 'code'>('phone');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (ready && user) navigate(next, { replace: true });
  }, [ready, user, next, navigate]);

  // Inside the telebirr SuperApp the only login is telebirr's own token — no phone/OTP form.
  // null = still finding out (the SuperApp can inject its bridge a moment after load).
  const [inSuperApp, setInSuperApp] = useState<boolean | null>(isInSuperApp() || null);
  useEffect(() => {
    if (inSuperApp === null) waitForSuperApp().then(setInSuperApp);
  }, [inSuperApp]);
  const signInWithTelebirr = useCallback(() => {
    setBusy(true);
    setError('');
    telebirrSignIn()
      .then((u) => {
        if (!u) throw new Error('telebirr did not confirm your account. Please try again.');
        signIn(u);
        navigate(next, { replace: true });
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  }, [signIn, navigate, next]);

  // run the telebirr sign-in once on arrival (not again after "Use phone number instead")
  const triedTelebirr = useRef(false);
  useEffect(() => {
    if (inSuperApp && !triedTelebirr.current) {
      triedTelebirr.current = true;
      signInWithTelebirr();
    }
  }, [inSuperApp, signInWithTelebirr]);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ devCode?: string }>('/auth/otp/request', { body: { phone } });
      setDevCode(r.devCode ?? null);
      setStage('code');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const s = await api<Session>('/auth/otp/verify', { body: { phone, code } });
      setSessionToken(s.accessToken);
      signIn(s.user);
      navigate(next, { replace: true });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (inSuperApp === null) {
    return (
      <AppShell title="Log in">
        <Spinner label="Loading…" />
      </AppShell>
    );
  }

  if (inSuperApp) {
    return (
      <AppShell title="Log in">
        <div className="card mt-4 p-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
            <Smartphone className="h-6 w-6" aria-hidden />
          </div>
          <h1 className="mt-3 text-xl font-bold text-slate-900">
            {busy ? 'Signing in with telebirr…' : 'Sign in with telebirr'}
          </h1>
          {error && <div className="mt-3 text-left"><ErrorNote message={error} /></div>}
          {!busy && (
            <>
              <button className="btn-primary mt-5 w-full" onClick={signInWithTelebirr}>
                Try again
              </button>
              {/* fallback so nobody is locked out if the host app gives no token */}
              {error && (
                <button className="btn-ghost mt-2 w-full" onClick={() => setInSuperApp(false)}>
                  Use phone number instead
                </button>
              )}
            </>
          )}
        </div>
        <Link to="/debug" className="mt-6 block text-center text-xs text-slate-400 underline">
          Diagnostics
        </Link>
      </AppShell>
    );
  }

  return (
    <AppShell title="Log in">
      <JourneyProgress step={1} />
      <div className="card mt-4 p-5">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
          <Smartphone className="h-6 w-6" aria-hidden />
        </div>
        <h1 className="mt-3 text-xl font-bold text-slate-900">Log in with your telebirr number</h1>
        <p className="mt-1 text-sm text-slate-500">
          Your subscriptions are paid with telebirr and your coins are converted to this number.
        </p>

        {stage === 'phone' ? (
          <form onSubmit={sendCode} className="mt-5 space-y-3">
            <label className="block text-sm font-medium text-slate-700" htmlFor="phone">
              Phone number
            </label>
            <input
              id="phone"
              className="input"
              inputMode="tel"
              autoComplete="tel"
              placeholder="09XX XXX XXX"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
            />
            <button className="btn-primary w-full" disabled={busy || phone.trim().length < 9}>
              {busy ? 'Sending…' : 'Send code'}
            </button>
          </form>
        ) : (
          <form onSubmit={verify} className="mt-5 space-y-3">
            <label className="block text-sm font-medium text-slate-700" htmlFor="code">
              6-digit code sent to {phone}
            </label>
            <input
              id="code"
              className="input text-center text-2xl tracking-[0.5em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              required
            />
            {devCode && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
                Development mode — your code is <strong>{devCode}</strong>
              </p>
            )}
            <button className="btn-primary w-full" disabled={busy || code.length !== 6}>
              {busy ? 'Checking…' : 'Log in'}
            </button>
            <button
              type="button"
              className="btn-ghost w-full"
              onClick={() => {
                setStage('phone');
                setCode('');
              }}
            >
              Use a different number
            </button>
          </form>
        )}
        {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      </div>
      <Link to="/debug" className="mt-6 block text-center text-xs text-slate-400 underline">
        Diagnostics
      </Link>
    </AppShell>
  );
}
