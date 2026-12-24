import React, { useEffect } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';
import type { ToastMessage } from '../types';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2.5rem)]"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function ToastItem({ toast, onDismiss }: { toast: ToastMessage; onDismiss: (id: string) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), 4500);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);

  const styles =
    toast.type === 'success'
      ? 'bg-white border-emerald-200 text-[#0F172A]'
      : toast.type === 'error'
      ? 'bg-white border-rose-200 text-[#0F172A]'
      : toast.type === 'warning'
      ? 'bg-[#FEF3C7] border-amber-200 text-[#0F172A]'
      : 'bg-white border-[#E2E8F0] text-[#0F172A]';

  const Icon =
    toast.type === 'success'
      ? CheckCircle2
      : toast.type === 'error'
      ? AlertCircle
      : toast.type === 'warning'
      ? AlertTriangle
      : Info;

  const iconColor =
    toast.type === 'success'
      ? 'text-[#059669]'
      : toast.type === 'error'
      ? 'text-rose-600'
      : toast.type === 'warning'
      ? 'text-[#D97706]'
      : 'text-[#4338CA]';

  return (
    <div className={`flex items-start gap-3 px-4 py-3 rounded-xl border shadow-sm transition-all ${styles}`}>
      <Icon className={`w-4.5 h-4.5 shrink-0 mt-0.5 ${iconColor}`} />
      <p className="text-sm leading-snug flex-1">{toast.text}</p>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className="text-[#475569] hover:text-[#0F172A] p-0.5 rounded transition-colors cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
