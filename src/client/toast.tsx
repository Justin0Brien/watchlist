import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export interface ToastOptions {
  message: string;
  actionLabel?: string;
  onAction?: () => Promise<void> | void;
  tone?: "default" | "error";
}

const event = "watchlist-toast";
export function showToast(options: ToastOptions) {
  window.dispatchEvent(new CustomEvent<ToastOptions>(event, { detail: options }));
}

/**
 * One toast at a time; actions such as Undo stay available for 10 seconds.
 * An open title card is a modal dialog, which makes the rest of the page inert,
 * so the card has its own host (inDialog) and the page's host stays quiet.
 */
export function ToastHost({ inDialog = false }: { inDialog?: boolean }) {
  const [toast, setToast] = useState<(ToastOptions & { key: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const current = useRef(toast);
  current.current = toast;
  useEffect(() => {
    const listener = (incoming: Event) => {
      if (Boolean(document.querySelector("dialog[open]")) !== inDialog) return;
      setToast({ ...(incoming as CustomEvent<ToastOptions>).detail, key: Date.now() });
    };
    window.addEventListener(event, listener);
    return () => {
      window.removeEventListener(event, listener);
      // When the card closes, hand an unfinished toast (and its Undo) back to the page.
      const left = current.current;
      if (inDialog && left) window.setTimeout(() => showToast(left), 0);
    };
  }, [inDialog]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.onAction ? 10_000 : 5_000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  if (!toast) return null;
  return <div className={`toast ${toast.tone === "error" ? "error" : ""}`} role="status" key={toast.key}>
    <span>{toast.message}</span>
    {toast.onAction && <button className="toast-action" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await toast.onAction?.(); setToast(null); }
      catch (reason) { setToast({ message: reason instanceof Error ? reason.message : "That didn't work", tone: "error", key: Date.now() }); }
      finally { setBusy(false); }
    }}>{toast.actionLabel ?? "Undo"}</button>}
    <button className="toast-close" onClick={() => setToast(null)} aria-label="Dismiss"><X size={16} /></button>
  </div>;
}
