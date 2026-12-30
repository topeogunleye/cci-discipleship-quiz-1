import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PrimaryView } from '../lib/deckNavigation';
import { PRODUCT_TOUR_STEPS, type TourStepDefinition } from '../lib/onboardingState';

export interface ProductTourOverlayProps {
  open: boolean;
  steps?: TourStepDefinition[];
  activeView: PrimaryView;
  onNavigateView?: (view: PrimaryView) => void;
  onComplete: () => void;
  onSkip: () => void;
}

interface SpotlightLayout {
  spot: { top: number; left: number; width: number; height: number } | null;
  cardWidth: number;
  cardLeft: number;
  cardMaxHeight: number;
  cardTop?: number;
  cardBottom?: number;
}

function findVisibleTarget(selectors: string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const selector of selectors) {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));
    for (const el of candidates) {
      const rects = el.getClientRects();
      if (rects.length === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
  }
  return null;
}

function computeSpotlightLayout(target: HTMLElement | null, estimatedHeight = 256): SpotlightLayout {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
  const margin = 12;
  const cardWidth = Math.max(240, Math.min(356, vw - margin * 2));

  if (!target) {
    const cardTop = Math.max(margin, Math.round(vh * 0.18));
    return {
      spot: null,
      cardWidth,
      cardLeft: Math.max(margin, Math.round((vw - cardWidth) / 2)),
      cardTop,
      cardMaxHeight: Math.max(160, vh - cardTop - margin),
    };
  }

  const r = target.getBoundingClientRect();
  const pad = 6;
  const spotLeft = Math.max(4, Math.round(r.left - pad));
  const spotTop = Math.max(4, Math.round(r.top - pad));
  const spotRight = Math.min(vw - 4, Math.round(r.right + pad));
  const spotBottom = Math.min(vh - 4, Math.round(r.bottom + pad));
  const spot = {
    top: spotTop,
    left: spotLeft,
    width: Math.max(24, spotRight - spotLeft),
    height: Math.max(24, spotBottom - spotTop),
  };

  const idealLeft = Math.round(spot.left + spot.width / 2 - cardWidth / 2);
  const cardLeft = Math.min(Math.max(margin, idealLeft), Math.max(margin, vw - cardWidth - margin));

  const gap = 10;
  const spaceBelow = vh - spotBottom - gap - margin;
  const spaceAbove = spotTop - gap - margin;

  if (spaceBelow >= estimatedHeight || (spaceBelow >= spaceAbove && spaceAbove < estimatedHeight)) {
    const cardTop = Math.max(margin, spotBottom + gap);
    return {
      spot,
      cardWidth,
      cardLeft,
      cardTop,
      cardMaxHeight: Math.max(150, vh - cardTop - margin),
    };
  }

  const cardBottom = Math.max(margin, vh - spotTop + gap);
  return {
    spot,
    cardWidth,
    cardLeft,
    cardBottom,
    cardMaxHeight: Math.max(150, vh - cardBottom - margin),
  };
}

export default function ProductTourOverlay({
  open,
  steps = PRODUCT_TOUR_STEPS,
  activeView,
  onNavigateView,
  onComplete,
  onSkip,
}: ProductTourOverlayProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [layout, setLayout] = useState<SpotlightLayout>(() => computeSpotlightLayout(null));
  const dialogRef = useRef<HTMLDivElement>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const safeIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const step = steps[safeIndex];
  const isLastStep = safeIndex === steps.length - 1;

  // Reset step counter and capture caller focus when opening
  useEffect(() => {
    if (!open) return;
    setStepIndex(0);
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
    return () => {
      previousFocusRef.current?.focus?.({ preventScroll: true });
    };
  }, [open]);

  // Ensure required view is active for the current step
  useEffect(() => {
    if (!open || !step?.view || !onNavigateView) return;
    if (activeView !== step.view) {
      onNavigateView(step.view);
    }
  }, [open, step, activeView, onNavigateView]);

  const refreshPosition = useCallback(
    (allowScrollIntoView: boolean) => {
      if (!open || !step) return;
      const target = findVisibleTarget(step.targetSelectors);
      if (target && allowScrollIntoView && typeof window !== 'undefined') {
        const rect = target.getBoundingClientRect();
        const style = window.getComputedStyle(target);
        const isFixedOrSticky = style.position === 'fixed' || style.position === 'sticky';
        if (!isFixedOrSticky && (rect.top < 76 || rect.bottom > window.innerHeight - 76)) {
          target.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
      }
      const measuredHeight = dialogRef.current?.scrollHeight ?? 256;
      setLayout(computeSpotlightLayout(findVisibleTarget(step.targetSelectors), measuredHeight));
    },
    [open, step],
  );

  useLayoutEffect(() => {
    if (!open) return;
    refreshPosition(true);
    nextBtnRef.current?.focus({ preventScroll: true });
  }, [open, safeIndex, activeView, refreshPosition]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onViewportChange = () => refreshPosition(false);
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, refreshPosition]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onSkip();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (isLastStep) onComplete();
        else setStepIndex((i) => Math.min(steps.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft' && safeIndex > 0) {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>('button:enabled'),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isLastStep, safeIndex, steps.length, onComplete, onSkip]);

  if (!open || !step || typeof document === 'undefined') return null;

  const overlay = (
    <div
      data-testid="product-tour-overlay"
      className="fixed inset-0 z-50"
      aria-live="polite"
    >
      {/* Clickable dim backdrop */}
      {layout.spot ? (
        <>
          <div
            aria-hidden="true"
            onClick={onSkip}
            className="fixed inset-0 bg-transparent"
          />
          <div
            aria-hidden="true"
            data-testid="product-tour-spotlight"
            style={{
              top: `${layout.spot.top}px`,
              left: `${layout.spot.left}px`,
              width: `${layout.spot.width}px`,
              height: `${layout.spot.height}px`,
              boxShadow: '0 0 0 9999px rgba(15, 12, 10, 0.62)',
            }}
            className="pointer-events-none fixed rounded-2xl border-2 border-brand ring-4 ring-brand/20 transition-all duration-200 motion-reduce:transition-none"
          />
        </>
      ) : (
        <div
          aria-hidden="true"
          onClick={onSkip}
          className="fixed inset-0 bg-black/60"
        />
      )}

      {/* Anchored Editorial Popover Card */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-tour-title"
        data-testid="product-tour-dialog"
        style={{
          width: `${layout.cardWidth}px`,
          left: `${layout.cardLeft}px`,
          ...(layout.cardTop !== undefined ? { top: `${layout.cardTop}px` } : {}),
          ...(layout.cardBottom !== undefined ? { bottom: `${layout.cardBottom}px` } : {}),
          maxHeight: `${layout.cardMaxHeight}px`,
        }}
        className="editorial-scroll fixed overflow-y-auto rounded-2xl border border-edge bg-card p-4 shadow-paper-lg sm:p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-crimson-text">
            {step.eyebrow}
          </span>
          <button
            type="button"
            data-testid="product-tour-skip-btn"
            onClick={onSkip}
            className="inline-flex min-h-9 items-center rounded-full px-2.5 text-xs font-semibold text-ink-muted transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            Skip
          </button>
        </div>

        <h3
          id="product-tour-title"
          className="mt-1.5 break-words font-serif text-lg font-medium leading-snug text-ink"
        >
          {step.title}
        </h3>
        <p className="mt-1.5 break-words text-xs leading-relaxed text-ink-secondary">
          {step.body}
        </p>

        {/* Step dots + Back/Next controls */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {steps.map((s, idx) => (
              <span
                key={s.id}
                className={`h-1.5 rounded-full transition-all ${
                  idx === safeIndex
                    ? 'w-5 bg-brand'
                    : idx < safeIndex
                      ? 'w-1.5 bg-olive'
                      : 'w-1.5 bg-edge'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {safeIndex > 0 && (
              <button
                type="button"
                data-testid="product-tour-back-btn"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex min-h-10 items-center justify-center rounded-full border border-edge bg-inset px-3.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                Back
              </button>
            )}
            <button
              ref={nextBtnRef}
              type="button"
              data-testid="product-tour-next-btn"
              onClick={() => {
                if (isLastStep) onComplete();
                else setStepIndex((i) => Math.min(steps.length - 1, i + 1));
              }}
              className="inline-flex min-h-10 items-center justify-center gap-1 rounded-full bg-brand px-4 py-1.5 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <span>{isLastStep ? 'Done' : 'Next'}</span>
              {!isLastStep && <span aria-hidden="true">→</span>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}
