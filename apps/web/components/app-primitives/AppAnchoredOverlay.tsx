"use client";

/**
 * AppAnchoredOverlay — the one way a popup escapes its ancestors.
 *
 * WHY THIS EXISTS
 *
 * A popup positioned `absolute` inside its trigger's panel is at the mercy of
 * every ancestor between it and the page. Any one of these traps it, and the
 * app-primitives surfaces use all of them:
 *
 *   - `backdrop-filter` (every `.app-panel`) creates a stacking context, so a
 *     child's `z-index` is only ordered WITHIN that panel. A later sibling
 *     panel — which paints after it in DOM order — covers the popup no matter
 *     how large the number is.
 *   - `container-type: inline-size` applies `contain: layout style
 *     inline-size`, and `contain: layout` also creates a stacking context.
 *   - `transform`, `filter` and `will-change` do the same, and additionally
 *     become the containing block for `position: fixed` descendants.
 *   - any ancestor `overflow` other than `visible` clips it.
 *
 * None of that is fixable from the popup. It is fixable by not being inside it:
 * the overlay renders through a portal as a direct child of `<body>`, with
 * `position: fixed` and coordinates derived from the anchor's own rect. It then
 * has exactly one ancestor, and one contractual layer
 * (`--layer-anchored-overlay`).
 *
 * This mechanism was written twice before — once inside `AppListbox`, once as
 * an absolutely-positioned dropdown in the Search typeahead that never worked.
 * It lives here once now, and both consume it.
 */

import * as React from "react";
import { createPortal } from "react-dom";

export interface AppAnchoredOverlayProps {
  /** The element the overlay is pinned to. */
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  children: React.ReactNode;
  /**
   * Called when a pointer goes down outside BOTH the anchor and the overlay.
   * The overlay lives in a portal, so an "inside" click is not a DOM
   * descendant of the anchor — this check has to know about both.
   */
  onPointerDownOutside?: () => void;
  className?: string;
  role?: string;
  id?: string;
  /** Forwarded to the overlay element so callers can focus / measure it. */
  overlayRef?: React.MutableRefObject<HTMLDivElement | null>;
  /**
   * Minimum room below the anchor before the overlay flips above it. Matches
   * the popup's own max height so it never opens into a sliver.
   */
  flipThreshold?: number;
  /**
   * Take the anchor's width (the default), or size from the overlay's own CSS.
   *
   * A listbox popup MUST match its trigger — a select whose options are wider
   * or narrower than the closed control reads as a different control. A filter
   * PANEL must not: its trigger is a small button, and inheriting ~90px turns
   * a two-column panel into a shredded ribbon of wrapped headings.
   *
   * When false, the overlay is also pinned by whichever edge keeps it on
   * screen — inline-end when the anchor sits in the far half of the viewport,
   * inline-start otherwise — because a panel wider than its trigger is the
   * only case that can overhang the viewport.
   */
  matchAnchorWidth?: boolean;
  /**
   * Layout fix 6 (2026-12-01) — open downward whenever the overlay can be made
   * to fit there: if the room below is short, the page is scrolled just enough
   * (never pushing the anchor under the sticky header) before flipping is
   * considered. Used by the row menu, whose first items are the ones that
   * vanished under the header at 200 % zoom when it flipped upward.
   */
  preferBelow?: boolean;
  [dataAttr: `data-${string}`]: unknown;
  [ariaAttr: `aria-${string}`]: unknown;
}

type Coords = {
  left?: number;
  right?: number;
  width?: number;
  top?: number;
  bottom?: number;
  /** Set only when the overlay cannot show all of its content: it scrolls. */
  maxHeight?: number;
};

/** Breathing room kept between the overlay and a viewport / header edge. */
const EDGE_GAP = 8;
/** Gap between the anchor and the overlay. */
const ANCHOR_GAP = 6;

/**
 * The part of the viewport's top that a sticky header covers. The app shell
 * declares it once as the document's `scroll-padding-top` (the same value
 * that keeps scrolled-to targets out from under the header, WCAG 2.4.11), so
 * the overlay reads that instead of knowing about the header.
 */
function obscuredTopInset(): number {
  if (typeof window === "undefined" || typeof document === "undefined") return 0;
  const raw = window.getComputedStyle(document.documentElement).scrollPaddingTop;
  const px = Number.parseFloat(raw ?? "");
  return Number.isFinite(px) && px > 0 ? px : 0;
}

export function AppAnchoredOverlay({
  anchorRef,
  open,
  children,
  onPointerDownOutside,
  className,
  role,
  id,
  overlayRef,
  flipThreshold = 280,
  matchAnchorWidth = true,
  preferBelow = false,
  ...passthrough
}: AppAnchoredOverlayProps) {
  const [coords, setCoords] = React.useState<Coords | null>(null);
  const localRef = React.useRef<HTMLDivElement | null>(null);
  // One measured pass per opening (the content's real height), and at most one
  // page scroll to make room below.
  const measuredRef = React.useRef(false);
  const scrolledRef = React.useRef(false);

  const setOverlayEl = React.useCallback(
    (el: HTMLDivElement | null) => {
      localRef.current = el;
      if (overlayRef) overlayRef.current = el;
    },
    [overlayRef],
  );

  const position = React.useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    let r = el.getBoundingClientRect();
    const inset = obscuredTopInset();
    // The content's natural height once it has rendered (the overlay itself
    // may be capped); before that, the caller's threshold stands in for it.
    const content = localRef.current?.firstElementChild as HTMLElement | null | undefined;
    const measured = content ? content.getBoundingClientRect().height : 0;
    const need = measured > 0 ? measured : flipThreshold;
    let spaceBelow = window.innerHeight - r.bottom - ANCHOR_GAP - EDGE_GAP;
    if (preferBelow && measured > 0 && need > spaceBelow && !scrolledRef.current) {
      // Make room below by scrolling the page, but never so far that the
      // anchor itself slides under the sticky header.
      scrolledRef.current = true;
      const room = r.top - inset - EDGE_GAP;
      const by = Math.min(need - spaceBelow, Math.max(0, room));
      if (by > 0 && typeof window.scrollBy === "function") {
        try {
          window.scrollBy({ top: by, left: 0, behavior: "auto" });
        } catch {
          /* no scrolling here (e.g. a test DOM) — the cap below still applies */
        }
        r = el.getBoundingClientRect();
        spaceBelow = window.innerHeight - r.bottom - ANCHOR_GAP - EDGE_GAP;
      }
    }
    // The room above ends at the sticky header, not at the viewport edge.
    const spaceAbove = r.top - ANCHOR_GAP - inset - EDGE_GAP;
    // Flip upward only when there is clearly not enough room below AND more
    // room above — otherwise a slightly short viewport makes the menu jump.
    // A prefer-below overlay flips only when it then fits completely.
    const openUp = preferBelow
      ? need > spaceBelow && need <= spaceAbove
      : spaceBelow < need && spaceAbove > spaceBelow;
    const room = Math.max(0, openUp ? spaceAbove : spaceBelow);
    // Whatever does not fit scrolls inside the overlay instead of hiding
    // under the header or past the viewport edge.
    const maxHeight = measured > 0 && measured > room ? Math.max(room, 96) : undefined;
    // Horizontal anchoring. Width-matching overlays always pin inline-start,
    // as they always have; a self-sized one pins to whichever edge keeps it
    // inside the viewport.
    const horizontal: Pick<Coords, "left" | "right" | "width"> = matchAnchorWidth
      ? { left: r.left, width: r.width }
      : r.left > window.innerWidth / 2
        ? { right: window.innerWidth - r.right }
        : { left: r.left };
    setCoords(
      openUp
        ? { ...horizontal, bottom: window.innerHeight - r.top + ANCHOR_GAP, maxHeight }
        : { ...horizontal, top: r.bottom + ANCHOR_GAP, maxHeight },
    );
  }, [anchorRef, flipThreshold, matchAnchorWidth, preferBelow]);

  // Pin to the anchor while open. `true` on the scroll listener catches
  // scrolling inside any ancestor, not just the page.
  React.useEffect(() => {
    if (!open) {
      setCoords(null);
      measuredRef.current = false;
      scrolledRef.current = false;
      return;
    }
    position();
    const onReflow = () => position();
    window.addEventListener("scroll", onReflow, true);
    window.addEventListener("resize", onReflow);
    return () => {
      window.removeEventListener("scroll", onReflow, true);
      window.removeEventListener("resize", onReflow);
    };
  }, [open, position]);

  // The portal mounts after the first coordinates are available. Measure the
  // actual menu here, including when a search result or a font changes its size.
  React.useLayoutEffect(() => {
    const menu = localRef.current?.firstElementChild;
    if (!open || !coords || !(menu instanceof HTMLElement) ||
        !menu.classList.contains("app-listbox__popup")) return;
    const fit = () => {
      menu.style.transform = "";
      const rect = menu.getBoundingClientRect();
      const left = Math.max(12, Math.min(rect.left, document.documentElement.clientWidth - 12 - rect.width));
      const shift = left - rect.left;
      if (shift) menu.style.transform = `translateX(${shift}px)`;
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(menu);
    return () => observer?.disconnect();
  }, [open, coords]);

  // Second pass, once the content exists: place it by its real height.
  React.useLayoutEffect(() => {
    if (!open || !coords || measuredRef.current) return;
    measuredRef.current = true;
    position();
  }, [open, coords, position]);

  React.useEffect(() => {
    if (!open || !onPointerDownOutside) return;
    const onDocPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (anchorRef.current?.contains(t)) return;
      if (localRef.current?.contains(t)) return;
      onPointerDownOutside();
    };
    document.addEventListener("pointerdown", onDocPointer, true);
    return () => document.removeEventListener("pointerdown", onDocPointer, true);
  }, [open, onPointerDownOutside, anchorRef]);

  if (!open || !coords || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={setOverlayEl}
      id={id}
      role={role}
      className={`app-anchored-overlay${className ? ` ${className}` : ""}`}
      // Coordinates only. The overlay's LOOK comes from `className`; what is
      // set here is measured geometry, which no stylesheet can know.
      style={{
        left: coords.left,
        right: coords.right,
        width: coords.width,
        top: coords.top,
        bottom: coords.bottom,
        ...(coords.maxHeight !== undefined ? { maxHeight: coords.maxHeight, overflowY: "auto" as const } : null),
      }}
      {...passthrough}
    >
      {children}
    </div>,
    document.body,
  );
}

export default AppAnchoredOverlay;
