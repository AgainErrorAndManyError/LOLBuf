import { useEffect, useState } from 'react';

/** Секундные часы для таймера лайв-игры. */
export function useClock(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}
