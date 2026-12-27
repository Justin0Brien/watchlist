import { useEffect } from "react";
import { api } from "./api";
import { historyChanged } from "./ui";
export function ActivitySync() {
  useEffect(() => {
    let last = 0,
      disposed = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      timer = undefined;
      try {
        const status = await api<{ syncing: boolean }>("/sync/status");
        if (disposed) return;
        if (status.syncing) timer = setTimeout(poll, 10000);
        else historyChanged();
      } catch {}
    };
    const trigger = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 120000)
        return;
      last = Date.now();
      void api<{ syncing: boolean }>("/sync/activity", { method: "POST" })
        .then((result) => {
          if (result.syncing && !disposed && !timer)
            timer = setTimeout(poll, 10000);
        })
        .catch(() => {});
    };
    trigger();
    window.addEventListener("pointerdown", trigger, { passive: true });
    window.addEventListener("keydown", trigger);
    window.addEventListener("focus", trigger);
    document.addEventListener("visibilitychange", trigger);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("pointerdown", trigger);
      window.removeEventListener("keydown", trigger);
      window.removeEventListener("focus", trigger);
      document.removeEventListener("visibilitychange", trigger);
    };
  }, []);
  return null;
}
