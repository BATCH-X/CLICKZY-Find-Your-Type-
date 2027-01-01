import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useCaptcha } from '../context/CaptchaContext.tsx';

/**
 * Unobtrusive, zero-layout-shift security notice rendered on authentication screens.
 * - When active: displays Google's required reCAPTCHA attribution in a compact muted line.
 * - When partially configured: shows exactly which key is missing.
 * - When not yet configured: transparently notes pending Google Cloud setup without faking protection.
 */
export function CaptchaNotice() {
  const { status } = useCaptcha();

  if (!status) {
    return (
      <p className="flex min-h-[20px] items-center gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
        <span>Authenticated sessions protect your messages and account.</span>
      </p>
    );
  }

  if (status.mode === 'active') {
    return (
      <p className="flex min-h-[20px] items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
        <span>
          Protected by reCAPTCHA Enterprise ·{' '}
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-[var(--divider)] underline-offset-2 hover:text-[var(--text-primary)]"
          >
            Privacy
          </a>{' '}
          ·{' '}
          <a
            href="https://policies.google.com/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-[var(--divider)] underline-offset-2 hover:text-[var(--text-primary)]"
          >
            Terms
          </a>
        </span>
      </p>
    );
  }

  if (status.mode === 'partial') {
    return (
      <div className="flex items-start gap-2 rounded-2xl border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-[11px] leading-relaxed text-[var(--text-primary)]">
        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning)]" />
        <span>
          reCAPTCHA Enterprise setup is incomplete. Missing:{' '}
          <strong className="font-semibold">{status.missing.join(', ')}</strong>.
        </span>
      </div>
    );
  }

  return (
    <p className="flex min-h-[20px] items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
      <span>reCAPTCHA Enterprise verification awaits Google Cloud site &amp; API key setup.</span>
    </p>
  );
}
