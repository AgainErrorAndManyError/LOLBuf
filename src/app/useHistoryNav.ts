import { useEffect } from 'react';
import { currentEntry } from './history';
import { useUi } from './store';

/**
 * «Назад / вперёд» по профилям: боковые кнопки мыши (button 3 и 4) и Alt+← / Alt+→, как в браузере.
 * Пока открыт модальный диалог (поиск, добавление аккаунта), история не листается.
 */
export function useHistoryNav() {
  useEffect(() => {
    const go = (delta: -1 | 1) => {
      if (document.querySelector('dialog[open]')) return;
      const before = currentEntry(useUi.getState())?.puuid;
      useUi.getState().navigate(delta);
      if (currentEntry(useUi.getState())?.puuid !== before) document.getElementById('main-scroll')?.scrollTo({ top: 0 });
    };
    const side = (e: MouseEvent) => (e.button === 3 ? -1 : e.button === 4 ? 1 : 0);
    // WebView2 сам листает свою историю по боковым кнопкам на mouseup — гасим и mousedown, и mouseup.
    const onDown = (e: MouseEvent) => {
      if (side(e)) e.preventDefault();
    };
    const onUp = (e: MouseEvent) => {
      const d = side(e);
      if (!d) return;
      e.preventDefault();
      go(d);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.repeat) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      go(e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
