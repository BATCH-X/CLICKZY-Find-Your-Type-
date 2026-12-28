import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  MailCheck,
  Moon,
  ShieldCheck,
  Sun,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { dataService } from '../services/data/index.ts';

export type AuthMode = 'welcome' | 'signup' | 'signin' | 'login';

interface AuthPageProps {
  mode: AuthMode;
}

const HERO_IMAGE = '/src/assets/images/clicksy_auth_hero_1798294834295.jpg';

const COUNTRY_CODES = [
  { code: '+1', label: 'US / CA (+1)' },
  { code: '+91', label: 'IN (+91)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+61', label: 'AU (+61)' },
  { code: '+49', label: 'DE (+49)' },
  { code: '+33', label: 'FR (+33)' },
  { code: '+81', label: 'JP (+81)' },
  { code: '+65', label: 'SG (+65)' },
  { code: '+971', label: 'UAE (+971)' },
];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function evaluatePasswordStrength(pw: string): { score: number; label: string; color: string } {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/[0-9]/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;

  if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-rose-500' };
  if (score === 2) return { score: 2, label: 'Fair', color: 'bg-amber-400' };
  if (score === 3 || score === 4) return { score: 3, label: 'Good', color: 'bg-[var(--accent)]' };
  return { score: 4, label: 'Strong', color: 'bg-emerald-500' };
}

function validateBirthDate(day: number, month: number, year: number): {
  valid: boolean;
  error?: string;
  iso?: string;
  age?: number;
  isMinor?: boolean;
} {
  if (!day || !month || !year) return { valid: false, error: 'Select your full date of birth.' };
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return { valid: false, error: 'Please select a valid calendar date.' };
  }
  const today = new Date();
  let age = today.getFullYear() - year;
  const m = today.getMonth() - (month - 1);
  if (m < 0 || (m === 0 && today.getDate() < day)) age -= 1;

  if (age < 13) {
    return { valid: false, error: 'You must be at least 13 years old to join CLICKSY.' };
  }
  if (age > 120) {
    return { valid: false, error: 'Please enter a valid birth year.' };
  }
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { valid: true, iso, age, isMinor: age < 18 };
}

export function AuthPage({ mode }: AuthPageProps) {
  const {
    login,
    signInWithGoogle,
    startEmailSignup,
    pendingVerificationEmail,
    resendVerificationEmail,
    completeEmailVerification,
    cancelPendingVerification,
    sendPasswordReset,
    accountDeletedMessage,
    clearAccountDeletedMessage,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const navigate = useNavigate();

  // Multi-step signup state (Steps 1..6)
  const [step, setStep] = useState(1);
  const [username, setUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid' | 'error'>('idle');
  const [usernameCheckError, setUsernameCheckError] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [contactMethod, setContactMethod] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('+1');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [dobDay, setDobDay] = useState('');
  const [dobMonth, setDobMonth] = useState('');
  const [dobYear, setDobYear] = useState('');
  const [displayName, setDisplayName] = useState('');

  // Sign-in state
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [rememberSession, setRememberSession] = useState(true);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSent, setResetSent] = useState(false);

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const currentYear = new Date().getFullYear();
  const years = useMemo(() => Array.from({ length: 108 }, (_, i) => currentYear - 13 - i), [currentYear]);
  const strength = useMemo(() => evaluatePasswordStrength(password), [password]);

  useEffect(() => {
    if (pendingVerificationEmail && mode === 'signup') {
      setStep(6);
    }
  }, [pendingVerificationEmail, mode]);

  useEffect(() => {
    if (mode !== 'signup' || step !== 1) return;
    const cleaned = username.trim().toLowerCase();
    if (!cleaned) {
      setUsernameStatus('idle');
      return;
    }
    if (!/^[a-z0-9_]{3,24}$/.test(cleaned)) {
      setUsernameStatus('invalid');
      return;
    }
    setUsernameStatus('checking');
    setUsernameCheckError('');
    let active = true;
    const timer = window.setTimeout(async () => {
      if (!dataService.isUsernameAvailable) {
        if (active) setUsernameStatus('available');
        return;
      }
      const res = await dataService.isUsernameAvailable(cleaned);
      if (!active) return;
      if (res.error) {
        setUsernameStatus('error');
        setUsernameCheckError(res.error);
      } else {
        setUsernameStatus(res.available ? 'available' : 'taken');
      }
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [username, mode, step]);

  const handleGoogle = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setSubmitting(true);
    try {
      await signInWithGoogle();
      showToast('Signed in with Google', 'success');
      navigate('/', { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleNextStep = async () => {
    if (submittingRef.current) return;
    setError('');
    if (step === 1) {
      const cleaned = username.trim().toLowerCase();
      if (!/^[a-z0-9_]{3,24}$/.test(cleaned)) {
        setError('Username must be 3–24 characters using lowercase letters, numbers, or underscores.');
        return;
      }
      if (usernameStatus === 'taken') {
        setError('That username is already taken. Try another one.');
        return;
      }
      if (usernameStatus === 'error') {
        setError(usernameCheckError || 'Could not verify username availability. Please try again.');
        return;
      }
      if (usernameStatus === 'checking') {
        setError('Checking username availability, one moment...');
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
        setError('Password must be at least 8 characters and include both letters and numbers.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setStep(3);
      return;
    }
    if (step === 3) {
      if (contactMethod === 'phone') {
        setError(
          'SMS phone OTP requires Firebase Blaze phone-auth setup and reCAPTCHA verification. Please register with your email address (and optionally include your mobile number), or use Continue with Google.'
        );
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setError('Enter a valid email address.');
        return;
      }
      setStep(4);
      return;
    }
    if (step === 4) {
      const dobCheck = validateBirthDate(Number(dobDay), Number(dobMonth), Number(dobYear));
      if (!dobCheck.valid) {
        setError(dobCheck.error || 'Enter a valid birthday.');
        return;
      }
      setStep(5);
      return;
    }
    if (step === 5) {
      if (displayName.trim().length < 1 || displayName.trim().length > 48) {
        setError('Enter a display name between 1 and 48 characters.');
        return;
      }
      const dobCheck = validateBirthDate(Number(dobDay), Number(dobMonth), Number(dobYear));
      if (!dobCheck.valid || !dobCheck.iso) {
        setError(dobCheck.error || 'Invalid birthday.');
        setStep(4);
        return;
      }
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const formattedPhone = phoneNumber.trim() ? `${countryCode} ${phoneNumber.trim()}` : '';
        await startEmailSignup({
          username: username.trim().toLowerCase(),
          email: email.trim(),
          phone: formattedPhone,
          password,
          confirmPassword,
          dateOfBirth: dobCheck.iso,
          isMinor: dobCheck.isMinor,
          displayName: displayName.trim(),
        });
        setStep(6);
        showToast('Verification email sent!', 'success');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to create account.');
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handleConfirmVerification = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setSubmitting(true);
    try {
      await completeEmailVerification();
      showToast('Account verified! Welcome to CLICKSY.', 'success');
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify email yet.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (submittingRef.current || resendCooldown > 0) return;
    submittingRef.current = true;
    setError('');
    setSubmitting(true);
    try {
      await resendVerificationEmail();
      setResendCooldown(60);
      showToast('Verification email resent.', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification email.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setSubmitting(true);
    try {
      await login({
        identifier: identifier.trim(),
        password: loginPassword,
        rememberSession,
      });
      showToast('Signed in successfully', 'success');
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setSubmitting(true);
    try {
      await sendPasswordReset(resetEmail);
      setResetSent(true);
      showToast('Password reset link sent', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset email.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const dobValidation =
    dobDay && dobMonth && dobYear
      ? validateBirthDate(Number(dobDay), Number(dobMonth), Number(dobYear))
      : null;

  return (
    <div className="ambient-backdrop relative flex min-h-[100dvh] items-center justify-center p-4 pt-safe pb-safe text-[var(--text-primary)] sm:p-6 lg:p-10">
      <div className="liquid-modal relative grid w-full max-w-[1080px] items-stretch overflow-hidden rounded-[32px] lg:grid-cols-12">
        {/* Corner Appearance Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          className="liquid-inset absolute right-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] sm:right-5 sm:top-5"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {/* Visual Brand Story Column */}
        <div className="relative hidden overflow-hidden bg-gradient-to-br from-[#0e1726] via-[#122645] to-[#0b1020] dark:from-[#000000] dark:via-[#121212] dark:to-[#0a0a0a] lg:col-span-6 lg:flex lg:flex-col lg:justify-between">
          <img
            src={HERO_IMAGE}
            alt="Friends laughing together on a rooftop at dusk"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/40 to-black/25" />

          <div className="relative z-10 p-9">
            <Link to="/" className="inline-flex items-center gap-2.5 select-none">
              <svg width="32" height="32" viewBox="0 0 36 36" fill="none" aria-hidden="true" className="shrink-0">
                <rect x="2" y="2" width="32" height="32" rx="10" fill="rgba(255,255,255,0.14)" stroke="rgba(255,255,255,0.32)" strokeWidth="1.2" />
                <circle cx="14.5" cy="18" r="5.8" stroke="rgba(255,255,255,0.72)" strokeWidth="2.3" />
                <circle cx="21.5" cy="18" r="5.8" stroke="#FFFFFF" strokeWidth="2.1" />
                <circle cx="18" cy="18" r="2" fill="#FFFFFF" />
              </svg>
              <span className="font-display text-[21px] font-semibold tracking-[-0.03em] text-white whitespace-nowrap">
                CLICKSY
              </span>
            </Link>
          </div>

          <div className="relative z-10 p-9">
            <h1 className="font-display text-[38px] font-semibold leading-[1.08] tracking-[-0.03em] text-white">
              Find Your Kind of Weird.
            </h1>
            <p className="mt-3 max-w-md text-[15px] leading-relaxed text-white/85">
              A global friendship-first social platform for genuine connections, stories, real-time chats, and authentic communities.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-white/75">
              <span>Verified accounts</span>
              <span aria-hidden="true">·</span>
              <span>Private messaging</span>
              <span aria-hidden="true">·</span>
              <span>Real friendships</span>
            </div>
          </div>
        </div>

        {/* Interactive Auth Column */}
        <div className="flex flex-col justify-center p-6 sm:p-10 lg:col-span-6 lg:p-12">
          <div className="mb-7 pr-12 lg:hidden">
            <Link to="/">
              <BrandLogo showTagline />
            </Link>
          </div>

          <SetupNotice />

          {accountDeletedMessage && (
            <div
              role="status"
              className="mb-5 flex items-start justify-between gap-3 rounded-2xl border border-[var(--success)]/30 bg-[var(--success-soft)] px-4 py-3 text-xs leading-relaxed text-[var(--text-primary)]"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
                <span>{accountDeletedMessage}</span>
              </div>
              <button
                type="button"
                aria-label="Dismiss message"
                onClick={clearAccountDeletedMessage}
                className="shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <XCircle className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Pending Email Verification Override */}
          {pendingVerificationEmail && mode !== 'signup' ? (
            <div className="space-y-5">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <MailCheck className="h-6 w-6" />
              </div>
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  Verify your email
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                  We sent a verification link to{' '}
                  <span className="font-semibold text-[var(--text-primary)]">{pendingVerificationEmail}</span>. Verify
                  your inbox to unlock your CLICKSY account.
                </p>
              </div>
              {error && (
                <p className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                  {error}
                </p>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmVerification}
                className="liquid-btn-primary flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                I&apos;ve verified my email — Continue
              </button>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <button
                  type="button"
                  disabled={submitting || resendCooldown > 0}
                  onClick={handleResend}
                  className="font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend verification email'}
                </button>
                <button
                  type="button"
                  onClick={() => cancelPendingVerification()}
                  className="hover:text-[var(--text-primary)]"
                >
                  Use another account
                </button>
              </div>
            </div>
          ) : mode === 'welcome' ? (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
                  Welcome to CLICKSY
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                  Sign in or create your account to join your circle, share moments, explore real communities, and message friends in real time.
                </p>
              </div>

              <div className="space-y-3">
                <Link
                  to="/signup"
                  className="liquid-btn-primary flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold"
                >
                  Create Account
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/signin"
                  className="liquid-btn-secondary flex h-12 w-full items-center justify-center rounded-full text-sm font-semibold"
                >
                  Sign In
                </Link>
              </div>

              <div className="relative flex items-center gap-3">
                <div className="h-px flex-1 bg-[var(--divider)]" />
                <span className="text-[11px] font-medium text-[var(--text-muted)]">or quick start</span>
                <div className="h-px flex-1 bg-[var(--divider)]" />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleGoogle}
                className="liquid-btn-secondary flex h-11 w-full items-center justify-center gap-2.5 rounded-full text-sm font-medium disabled:opacity-45"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.8 9.1-7.3 0-.5-.1-.9-.1-1.3H12z" />
                </svg>
                Continue with Google
              </button>

              {error && (
                <p className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                  {error}
                </p>
              )}

              <p className="flex items-center gap-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                Authenticated sessions keep private messages, profiles, and notifications protected.
              </p>
            </div>
          ) : mode === 'signup' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (step < 6) {
                  void handleNextStep();
                } else {
                  void handleConfirmVerification();
                }
              }}
              className="space-y-5"
            >
              {/* Step Progress */}
              <div>
                <div className="mb-2 flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span className="font-medium tabular-nums">Step {step} of 6</span>
                  <span>
                    {['Username', 'Password', 'Contact', 'Birthday', 'Display name', 'Verify'][step - 1]}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--hover-bg)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                    style={{ width: `${(step / 6) * 100}%` }}
                  />
                </div>
              </div>

              {step === 1 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      Choose your username
                    </h2>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">
                      Pick a unique handle using letters, numbers, and underscores.
                    </p>
                  </div>
                  <div>
                    <label htmlFor="step-username" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                      Username
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm text-[var(--text-muted)]">
                        @
                      </span>
                      <input
                        id="step-username"
                        type="text"
                        autoFocus
                        value={username}
                        onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase())}
                        maxLength={24}
                        placeholder="your_username"
                        className="liquid-input h-11 w-full rounded-2xl pl-8 pr-10 text-sm"
                      />
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2">
                        {usernameStatus === 'checking' && (
                          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                        )}
                        {usernameStatus === 'available' && (
                          <CheckCircle2 className="h-4 w-4 text-[var(--success)]" />
                        )}
                        {(usernameStatus === 'taken' || usernameStatus === 'invalid') && (
                          <XCircle className="h-4 w-4 text-[var(--danger)]" />
                        )}
                      </span>
                    </div>
                    {usernameStatus === 'available' && (
                      <p className="mt-1.5 text-xs text-[var(--success)]">@{username.toLowerCase()} is available!</p>
                    )}
                    {usernameStatus === 'taken' && (
                      <p className="mt-1.5 text-xs text-[var(--danger)]">That username is already taken.</p>
                    )}
                    {usernameStatus === 'invalid' && (
                      <p className="mt-1.5 text-xs text-[var(--warning)]">
                        Use 3–24 characters: letters, numbers, or underscores.
                      </p>
                    )}
                    {usernameStatus === 'error' && (
                      <p className="mt-1.5 text-xs text-[var(--warning)]">
                        {usernameCheckError || 'Unable to verify username right now. Please retry.'}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      Create your password
                    </h2>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">
                      Use at least 8 characters with letters and numbers.
                    </p>
                  </div>
                  <div>
                    <label htmlFor="step-password" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="step-password"
                        type={showPassword ? 'text' : 'password'}
                        autoFocus
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Create a strong password"
                        className="liquid-input h-11 w-full rounded-2xl px-4 pr-10 text-sm"
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {password && (
                      <div className="mt-2.5 space-y-1">
                        <div className="grid grid-cols-4 gap-1">
                          {[1, 2, 3, 4].map((idx) => (
                            <div
                              key={idx}
                              className={`h-1 rounded-full ${
                                idx <= strength.score ? strength.color : 'bg-[var(--hover-bg)]'
                              }`}
                            />
                          ))}
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)]">Strength: {strength.label}</p>
                      </div>
                    )}
                  </div>
                  <div>
                    <label htmlFor="step-confirm" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                      Confirm password
                    </label>
                    <input
                      id="step-confirm"
                      type={showPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                    <span className={password.length >= 8 ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'}>
                      {password.length >= 8 ? '✓' : '·'} 8+ characters
                    </span>
                    <span className={/[a-zA-Z]/.test(password) ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'}>
                      {/[a-zA-Z]/.test(password) ? '✓' : '·'} Contains a letter
                    </span>
                    <span className={/[0-9]/.test(password) ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'}>
                      {/[0-9]/.test(password) ? '✓' : '·'} Contains a number
                    </span>
                    <span
                      className={
                        confirmPassword.length > 0 && password === confirmPassword
                          ? 'text-[var(--success)]'
                          : 'text-[var(--text-muted)]'
                      }
                    >
                      {confirmPassword.length > 0 && password === confirmPassword ? '✓' : '·'} Passwords match
                    </span>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      How can we reach you?
                    </h2>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">
                      We&apos;ll send a verification link to activate your account safely.
                    </p>
                  </div>
                  <div className="liquid-segmented grid grid-cols-2 gap-1 rounded-2xl p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setContactMethod('email');
                        setError('');
                      }}
                      className={`h-9 rounded-xl text-xs font-semibold transition-all ${
                        contactMethod === 'email'
                          ? 'liquid-segmented-active'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Email address
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContactMethod('phone');
                        setError('');
                      }}
                      className={`h-9 rounded-xl text-xs font-semibold transition-all ${
                        contactMethod === 'phone'
                          ? 'liquid-segmented-active'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Phone number
                    </button>
                  </div>

                  {contactMethod === 'email' ? (
                    <>
                      <div>
                        <label htmlFor="step-email" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                          Email address
                        </label>
                        <input
                          id="step-email"
                          type="email"
                          autoFocus
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@gmail.com"
                          className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="step-phone-opt" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                          Mobile number (optional, kept private)
                        </label>
                        <div className="flex gap-2">
                          <select
                            value={countryCode}
                            onChange={(e) => setCountryCode(e.target.value)}
                            className="liquid-input h-11 rounded-2xl px-2.5 text-xs"
                          >
                            {COUNTRY_CODES.map((c) => (
                              <option key={c.code} value={c.code}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          <input
                            id="step-phone-opt"
                            type="tel"
                            value={phoneNumber}
                            onChange={(e) => setPhoneNumber(e.target.value.replace(/[^0-9\s-]/g, '').slice(0, 15))}
                            placeholder="Phone number"
                            className="liquid-input h-11 min-w-0 flex-1 rounded-2xl px-4 text-sm"
                          />
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-2xl border border-[var(--warning)]/25 bg-[var(--warning-soft)] p-4 text-xs leading-relaxed text-[var(--text-primary)]">
                      Phone OTP verification requires enabling Firebase Phone Auth with SMS quotas (Blaze plan) and reCAPTCHA. Switch back to <strong>Email address</strong> to verify your account free via email, or use <strong>Continue with Google</strong>.
                    </div>
                  )}
                </div>
              )}

              {step === 4 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      When&apos;s your birthday?
                    </h2>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">
                      Your full birth date is kept private and never shown on your public profile.
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">Day</label>
                      <select
                        value={dobDay}
                        onChange={(e) => setDobDay(e.target.value)}
                        className="liquid-input h-11 w-full rounded-2xl px-3 text-sm"
                      >
                        <option value="">Day</option>
                        {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">Month</label>
                      <select
                        value={dobMonth}
                        onChange={(e) => setDobMonth(e.target.value)}
                        className="liquid-input h-11 w-full rounded-2xl px-2.5 text-sm"
                      >
                        <option value="">Month</option>
                        {MONTHS.map((m, idx) => (
                          <option key={m} value={idx + 1}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">Year</label>
                      <select
                        value={dobYear}
                        onChange={(e) => setDobYear(e.target.value)}
                        className="liquid-input h-11 w-full rounded-2xl px-2.5 text-sm"
                      >
                        <option value="">Year</option>
                        {years.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {dobValidation?.valid && dobValidation.isMinor && (
                    <p className="rounded-2xl border border-[var(--accent-ring)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
                      Privacy protection enabled: accounts under 18 start as <strong>Private</strong> by default so you approve every follower.
                    </p>
                  )}
                </div>
              )}

              {step === 5 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      What should we call you?
                    </h2>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">
                      This is the name people see across CLICKSY.
                    </p>
                  </div>
                  <div>
                    <label htmlFor="step-displayname" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                      Display name
                    </label>
                    <input
                      id="step-displayname"
                      type="text"
                      autoFocus
                      maxLength={48}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your name"
                      className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                    />
                  </div>
                  <div className="liquid-inset flex items-center gap-3 rounded-2xl p-4">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-semibold text-[var(--text-on-accent)]">
                      {(displayName.trim() || username || 'C').slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {displayName.trim() || 'Your Name'}
                      </p>
                      <p className="truncate text-xs text-[var(--text-muted)]">@{username || 'username'}</p>
                    </div>
                  </div>
                </div>
              )}

              {step === 6 && (
                <div className="space-y-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                    <MailCheck className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      Verify your email
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                      We sent a verification link to{' '}
                      <span className="font-semibold text-[var(--text-primary)]">
                        {pendingVerificationEmail || email}
                      </span>
                      . Click the link, then press Continue to finish creating your profile.
                    </p>
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      Your profile remains inactive and protected until your email is verified.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleConfirmVerification}
                    className="liquid-btn-primary flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-50"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    I&apos;ve verified my email — Finish &amp; Enter
                  </button>
                  <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                    <button
                      type="button"
                      onClick={handleResend}
                      disabled={submitting || resendCooldown > 0}
                      className="font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                    >
                      {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend email'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await cancelPendingVerification();
                        setStep(1);
                      }}
                      className="hover:text-[var(--text-primary)]"
                    >
                      Start over
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <p className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                  {error}
                </p>
              )}

              {step < 6 && (
                <div className="flex items-center gap-3 pt-1">
                  {step > 1 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setStep((s) => Math.max(1, s - 1));
                      }}
                      className="liquid-btn-secondary inline-flex h-11 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-medium"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back
                    </button>
                  ) : (
                    <Link
                      to="/"
                      className="liquid-btn-secondary inline-flex h-11 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-medium"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Welcome
                    </Link>
                  )}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="liquid-btn-primary flex h-11 flex-1 items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-50"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {step === 5 ? 'Create Account & Verify' : 'Continue'}
                    {!submitting && step < 5 && <ArrowRight className="h-4 w-4" />}
                  </button>
                </div>
              )}

              {step === 1 && (
                <>
                  <div className="relative flex items-center gap-3">
                    <div className="h-px flex-1 bg-[var(--divider)]" />
                    <span className="text-[11px] font-medium text-[var(--text-muted)]">or</span>
                    <div className="h-px flex-1 bg-[var(--divider)]" />
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleGoogle}
                    className="liquid-btn-secondary flex h-11 w-full items-center justify-center gap-2.5 rounded-full text-sm font-medium disabled:opacity-45"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.8 9.1-7.3 0-.5-.1-.9-.1-1.3H12z" />
                    </svg>
                    Continue with Google
                  </button>
                </>
              )}

              <p className="text-center text-xs text-[var(--text-muted)]">
                Already have an account?{' '}
                <Link to="/signin" className="font-semibold text-[var(--accent)] hover:underline">
                  Sign in
                </Link>
              </p>
            </form>
          ) : resetOpen ? (
            <form onSubmit={handlePasswordReset} className="space-y-4">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  Reset your password
                </h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Enter your registered email and we&apos;ll send a reset link.
                </p>
              </div>
              {resetSent ? (
                <p className="rounded-2xl border border-[var(--success)]/30 bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--text-primary)]">
                  Check your inbox at <strong>{resetEmail}</strong> for your password reset link.
                </p>
              ) : (
                <div>
                  <label htmlFor="reset-email" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                    Email address
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                  />
                </div>
              )}
              {error && (
                <p className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                  {error}
                </p>
              )}
              {!resetSent && (
                <button
                  type="submit"
                  disabled={submitting}
                  className="liquid-btn-primary flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-50"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Send reset link
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setResetOpen(false);
                  setResetSent(false);
                  setError('');
                }}
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Back to sign in
              </button>
            </form>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)] sm:text-[28px]">
                  Sign in to CLICKSY
                </h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Pick up your conversations and see what your circle is sharing.
                </p>
              </div>

              <div>
                <label htmlFor="login-identifier" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Email address
                </label>
                <input
                  id="login-identifier"
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com"
                  className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                />
                <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                  Sign in with your registered email address or Continue with Google.
                </p>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="login-password" className="text-xs font-medium text-[var(--text-secondary)]">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setResetEmail(identifier.includes('@') ? identifier : '');
                      setResetOpen(true);
                      setError('');
                    }}
                    className="text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showLoginPw ? 'text' : 'password'}
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="liquid-input h-11 w-full rounded-2xl px-4 pr-10 text-sm"
                  />
                  <button
                    type="button"
                    aria-label={showLoginPw ? 'Hide password' : 'Show password'}
                    onClick={() => setShowLoginPw((v) => !v)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {showLoginPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={rememberSession}
                  onChange={(e) => setRememberSession(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--input-border)] accent-[var(--accent)]"
                />
                Remember my session on this device
              </label>

              {error && (
                <p className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="liquid-btn-primary flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-45"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Sign in
              </button>

              <div className="relative flex items-center gap-3">
                <div className="h-px flex-1 bg-[var(--divider)]" />
                <span className="text-[11px] font-medium text-[var(--text-muted)]">or</span>
                <div className="h-px flex-1 bg-[var(--divider)]" />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleGoogle}
                className="liquid-btn-secondary flex h-11 w-full items-center justify-center gap-2.5 rounded-full text-sm font-medium disabled:opacity-45"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.8 9.1-7.3 0-.5-.1-.9-.1-1.3H12z" />
                </svg>
                Continue with Google
              </button>

              <div className="flex items-center justify-between pt-2 text-xs text-[var(--text-muted)]">
                <span>
                  New to CLICKSY?{' '}
                  <Link to="/signup" className="font-semibold text-[var(--accent)] hover:underline">
                    Create account
                  </Link>
                </span>
                <Link to="/" className="hover:text-[var(--text-primary)]">
                  Back
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
