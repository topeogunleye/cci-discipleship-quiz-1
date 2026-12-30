import type { FirstStepId, FirstStepsProgress } from '../lib/onboardingState';

export interface FirstStepsCardProps {
  progress: FirstStepsProgress;
  onSelectStep: (stepId: FirstStepId) => void;
  onStartTour: () => void;
  onDismiss: () => void;
}

export default function FirstStepsCard({
  progress,
  onSelectStep,
  onStartTour,
  onDismiss,
}: FirstStepsCardProps) {
  if (!progress.shouldShowCard) return null;

  const pct = Math.round((progress.completedCount / progress.totalCount) * 100);

  return (
    <section
      id="first-steps-guide"
      tabIndex={-1}
      aria-label="First steps guide"
      data-testid="first-steps-card"
      className="index-card-surface scroll-mt-24 rounded-3xl p-4 focus:outline-none sm:p-6"
    >
      <div className="flex flex-col gap-3 border-b border-hairline pb-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-crimson-text">
              Getting Started
            </span>
            <span
              data-testid="first-steps-progress-pill"
              className="rounded-full bg-brass-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold text-brass-text"
            >
              {progress.completedCount}/{progress.totalCount} done
            </span>
          </div>
          <h2 className="mt-1 font-serif text-lg font-medium leading-snug text-ink sm:text-xl">
            First steps in DiscipleOS
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
            Explore at your own pace—your study progress saves offline automatically.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="start-product-tour-btn"
            onClick={onStartTour}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-brand/30 bg-crimson-soft px-3.5 py-1.5 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <span>Take 30s tour</span>
          </button>
          <button
            type="button"
            data-testid="dismiss-first-steps-btn"
            onClick={onDismiss}
            aria-label="Dismiss first steps guide"
            className="inline-flex min-h-11 min-w-[44px] items-center justify-center rounded-full border border-hairline bg-inset px-3 py-1.5 text-xs font-semibold text-ink-muted transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            Dismiss
          </button>
        </div>
      </div>

      {/* Subtle progress bar */}
      <div
        aria-hidden="true"
        className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-subtle"
      >
        <div
          className="h-full rounded-full bg-olive transition-[width] duration-300 ease-out"
          style={{ width: `${Math.max(6, pct)}%` }}
        />
      </div>

      <ul className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
        {progress.steps.map((step, index) => (
          <li key={step.id} className="min-w-0">
            <button
              type="button"
              data-testid={`first-step-${step.id}`}
              onClick={() => onSelectStep(step.id)}
              className={`group flex min-h-[48px] w-full min-w-0 items-start gap-2.5 rounded-2xl border p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                step.completed
                  ? 'border-olive/30 bg-olive-soft/55 text-ink'
                  : 'border-hairline bg-inset/80 text-ink hover:border-brand/40 hover:bg-card hover:shadow-paper'
              }`}
            >
              <span
                aria-hidden="true"
                className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                  step.completed
                    ? 'bg-olive text-white'
                    : 'border border-edge bg-card text-ink-secondary group-hover:border-brand group-hover:text-crimson-text'
                }`}
              >
                {step.completed ? '✓' : index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center justify-between gap-1.5">
                  <span
                    className={`break-words text-xs font-semibold leading-snug ${
                      step.completed ? 'text-olive-text' : 'text-ink'
                    }`}
                  >
                    {step.title}
                  </span>
                  <span
                    className={`shrink-0 text-[11px] font-semibold ${
                      step.completed
                        ? 'text-olive-text'
                        : 'text-crimson-text group-hover:underline'
                    }`}
                  >
                    {step.completed ? 'Done' : `${step.ctaLabel} →`}
                  </span>
                </span>
                <span className="mt-0.5 block break-words text-[11px] leading-snug text-ink-muted">
                  {step.description}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
