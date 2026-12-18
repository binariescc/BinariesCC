export interface FeedbackController {
  showToast(message: string): void;
  pulseBrand(): void;
  copyText(text: string, message: string, triggerBtn?: HTMLButtonElement | null): Promise<void>;
}

const TOAST_DURATION_MS = 2300;
const COPY_HOLD_MS = 1400;

/**
 * Coordinates Copy -> Check icon rolls, subtle brand-mark pulses, and the
 * bottom-right solid pill toast, plus binds static repo copy buttons.
 */
export function createFeedbackController(reducedMotion: boolean): FeedbackController {
  const brandMarks = document.querySelectorAll<HTMLElement>('.brand-mark');
  const toastEl = document.getElementById('pill-toast');
  const toastTextEl = document.getElementById('pill-toast-text');

  let toastTimer: number | null = null;
  const copyTimers = new WeakMap<HTMLButtonElement, number>();

  const showToast = (message: string) => {
    if (!toastEl || !toastTextEl) return;
    toastTextEl.textContent = message;
    toastEl.dataset.visible = 'true';

    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.dataset.visible = 'false';
      toastTimer = null;
    }, TOAST_DURATION_MS);
  };

  const pulseBrand = () => {
    if (reducedMotion) return;
    brandMarks.forEach((el) => {
      el.dataset.pulse = 'false';
      void el.offsetWidth;
      el.dataset.pulse = 'true';
    });
  };

  const copyText = async (
    text: string,
    message: string,
    triggerBtn?: HTMLButtonElement | null
  ) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard API may be restricted in non-secure contexts
    }

    if (triggerBtn) {
      const prevTimer = copyTimers.get(triggerBtn);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);

      triggerBtn.dataset.copied = 'true';
      const nextTimer = window.setTimeout(() => {
        triggerBtn.dataset.copied = 'false';
        copyTimers.delete(triggerBtn);
      }, COPY_HOLD_MS);
      copyTimers.set(triggerBtn, nextTimer);
    }

    pulseBrand();
    showToast(message);
  };

  document.querySelectorAll<HTMLButtonElement>('[data-copy-snippet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const snippet = btn.dataset.copySnippet ?? '';
      const label = btn.dataset.copyLabel ?? 'repo';
      if (snippet) {
        void copyText(snippet, `Скопирована настройка ${label}`, btn);
      }
    });
  });

  return { showToast, pulseBrand, copyText };
}
