import { useEffect, type RefObject } from "react";

/** CSS variable the toast viewport reads for its bottom offset (ui/toast.tsx). */
export const TOAST_OFFSET_VAR = "--toast-bottom-offset";

/** MUX-5 (F29) — while `ref`'s element is mounted, toasts sit above its top edge,
 *  so a toast never covers the map's legend or distance-band bar. */
export function useToastClearance(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty(TOAST_OFFSET_VAR, `${Math.max(0, Math.round(window.innerHeight - el.getBoundingClientRect().top))}px`);
    set();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    ro?.observe(el);
    window.addEventListener("resize", set);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", set);
      root.style.removeProperty(TOAST_OFFSET_VAR);
    };
  }, [ref]);
}
