import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Minimal cart line shape needed to detect what changed between renders. */
export interface CartLineLike {
  id: number;
  name?: string;
  quantity: number;
  presentationQuantity?: number;
  selectedPresentation?: { id?: number } | null;
}

/** Rows rendered by the list must carry `data-cart-row={index}`. */
const ROW_SELECTOR = 'tbody tr[data-cart-row]';
/** How long the "just added" highlight stays on the row. */
const HIGHLIGHT_MS = 1600;
/** Breathing room so the row is not glued to the header/bottom edge. */
const SCROLL_MARGIN = 8;

/**
 * Identity of a cart line: same product + presentation. Unregistered products
 * share the generic id, so the name is part of the key too.
 */
const lineKey = (item: CartLineLike) =>
  `${item.id}-${item.selectedPresentation?.id ?? 'default'}-${item.name ?? ''}`;

const prefersReducedMotion = () =>
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * Index of the row that was just added or whose quantity went up, or null.
 * - Cart grew       -> the last row (new lines are appended).
 * - Same length     -> the first row (same identity) whose quantity increased.
 * - Removal/decrease -> null (no auto-scroll).
 */
function findChangedIndex(prev: CartLineLike[], next: CartLineLike[]): number | null {
  if (next.length === 0) return null;
  if (next.length > prev.length) return next.length - 1;
  if (next.length !== prev.length) return null;
  for (let i = 0; i < next.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (lineKey(a) !== lineKey(b)) continue;
    const grew =
      b.quantity > a.quantity || (b.presentationQuantity ?? 0) > (a.presentationQuantity ?? 0);
    if (grew) return i;
  }
  return null;
}

/**
 * Keeps the sales cart list user-friendly as it grows:
 * - scrolls smoothly to the line that was just added (or incremented),
 * - flags it for a short highlight,
 * - reports how many rows are hidden above/below to show indicators.
 */
export function useCartListScroll(items: CartLineLike[]) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevItemsRef = useRef<CartLineLike[]>(items);
  const highlightTimerRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);

  const [highlightIndex, setHighlightIndex] = useState<number | null>(null);
  const [hiddenAbove, setHiddenAbove] = useState(0);
  const [hiddenBelow, setHiddenBelow] = useState(0);

  /** Height of the sticky table header (rows behind it are not visible). */
  const headerHeight = (container: HTMLElement) =>
    container.querySelector('thead')?.getBoundingClientRect().height ?? 0;

  /** Counts rows fully hidden above and below the visible area. */
  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const visibleTop = container.getBoundingClientRect().top + headerHeight(container);
    const visibleBottom = container.getBoundingClientRect().bottom;
    let above = 0;
    let below = 0;
    container.querySelectorAll<HTMLElement>(ROW_SELECTOR).forEach((row) => {
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= visibleTop + 2) above += 1;
      else if (rect.top >= visibleBottom - 2) below += 1;
    });
    setHiddenAbove(above);
    setHiddenBelow(below);
  }, []);

  /** rAF-throttled measure (scroll fires many times per frame). */
  const scheduleMeasure = useCallback(() => {
    if (frameRef.current != null) return;
    frameRef.current = globalThis.requestAnimationFrame(() => {
      frameRef.current = null;
      measure();
    });
  }, [measure]);

  /** Scrolls just enough to show the row, accounting for the sticky header. */
  const revealRow = useCallback((index: number) => {
    const container = containerRef.current;
    const row = container?.querySelector<HTMLElement>(`tr[data-cart-row="${index}"]`);
    if (!container || !row) return;
    const containerRect = container.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const rowTop = rowRect.top - containerRect.top + container.scrollTop;
    const rowBottom = rowTop + rowRect.height;
    const viewTop = container.scrollTop + headerHeight(container);
    const viewBottom = container.scrollTop + container.clientHeight;

    let target: number | null = null;
    if (rowTop < viewTop) target = rowTop - headerHeight(container) - SCROLL_MARGIN;
    else if (rowBottom > viewBottom) target = rowBottom - container.clientHeight + SCROLL_MARGIN;
    if (target === null) return;

    container.scrollTo({ top: Math.max(0, target), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, []);

  // After every cart change: reveal + highlight the affected row.
  useLayoutEffect(() => {
    const prev = prevItemsRef.current;
    prevItemsRef.current = items;
    const changed = findChangedIndex(prev, items);
    if (changed !== null) {
      revealRow(changed);
      setHighlightIndex(changed);
      if (highlightTimerRef.current != null) globalThis.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = globalThis.setTimeout(() => setHighlightIndex(null), HIGHLIGHT_MS);
    }
    scheduleMeasure();
  }, [items, revealRow, scheduleMeasure]);

  // Keep indicators in sync while scrolling or when the panel is resized.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    container.addEventListener('scroll', scheduleMeasure, { passive: true });
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => scheduleMeasure()) : null;
    observer?.observe(container);
    return () => {
      container.removeEventListener('scroll', scheduleMeasure);
      observer?.disconnect();
    };
  }, [scheduleMeasure]);

  // Cleanup timers on unmount.
  useEffect(
    () => () => {
      if (highlightTimerRef.current != null) globalThis.clearTimeout(highlightTimerRef.current);
      if (frameRef.current != null) globalThis.cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const scrollToTop = useCallback(() => {
    containerRef.current?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, []);

  const scrollToBottom = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    container.scrollTo({
      top: container.scrollHeight,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, []);

  return { containerRef, highlightIndex, hiddenAbove, hiddenBelow, scrollToTop, scrollToBottom };
}
