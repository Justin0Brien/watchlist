import { createContext, useContext, useEffect, useState } from "react";
import { midnightDelay } from "../shared/card-activity";
export const CardTimezone = createContext("Europe/London");
export function useCardClock() {
  const timeZone = useContext(CardTimezone) || "Europe/London";
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      timer = setTimeout(refresh, midnightDelay(current, timeZone));
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [timeZone]);
  return { now, timeZone };
}
