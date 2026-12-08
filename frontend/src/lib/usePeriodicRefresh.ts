import { useEffect, useEffectEvent } from "react";

export const REFRESH_INTERVAL_MS = 60_000;

/** Calls the latest `refresh` once a minute while the tab is visible. */
export const usePeriodicRefresh = (refresh: () => void) => {
  const tick = useEffectEvent(() => {
    if (!document.hidden) {
      refresh();
    }
  });

  useEffect(() => {
    const id = setInterval(tick, REFRESH_INTERVAL_MS);
    return () => clearInterval(id);
  }, []);
};
