import { Flag, Loader2, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useToast } from './Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { dataService } from '../services/data/index.ts';

interface ReportModalProps {
  targetType: 'user' | 'post' | 'message';
  targetId: string;
  targetLabel: string;
  onClose: () => void;
}

const REPORT_REASONS = [
  'Harassment or bullying',
  'Spam or scam',
  'Hate speech or abuse',
  'Inappropriate content',
  'Impersonation',
  'Safety concern',
];

export function ReportModal({ targetType, targetId, targetLabel, onClose }: ReportModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !dataService.submitReport) return;
    setSubmitting(true);
    try {
      await dataService.submitReport({
        reporterId: user.id,
        targetType,
        targetId,
        reason,
        details: details.trim(),
      });
      showToast('Report submitted. Thank you for helping keep the community safe.', 'success');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to submit report.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Report ${targetType}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-md space-y-4 rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Flag className="h-4 w-4 text-[var(--danger)]" />
            <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Report {targetType}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          Tell us what&apos;s wrong with{' '}
          <span className="font-semibold text-[var(--text-primary)]">{targetLabel}</span>. Reports are kept confidential.
        </p>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">Reason</label>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="liquid-input h-11 w-full rounded-2xl px-3.5 text-sm"
          >
            {REPORT_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Additional details (optional)
          </label>
          <textarea
            rows={3}
            maxLength={500}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Share any context that helps review this report..."
            className="liquid-input w-full resize-none rounded-2xl p-3.5 text-sm"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--danger)] px-5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Submit report
          </button>
        </div>
      </form>
    </div>
  );
}
