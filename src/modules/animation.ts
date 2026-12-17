import { OneKit } from '../core/index';

/**
 * Animation bookkeeping.
 *
 * Each element has at most one "current" animation record. Starting a new
 * animation supersedes the previous one: its pending timers are cleared
 * and, belt-and-braces, every timer callback re-checks that its record is
 * still current before touching styles. Previously a slow animation's
 * cleanup timer fired after a newer animation had started and clobbered
 * it (e.g. scaleIn(1000) followed by scaleOut(100) had its transition
 * wiped at t=1000, mid-flight).
 *
 * The element's original inline styles are snapshotted before the first
 * animation in a sequence and restored when it finishes, instead of
 * leaving `transform: scale(1); opacity: 1` etc. behind forever and
 * destroying author styles such as `transform: rotate(5deg)`. "Out"
 * animations are the exception: their hidden end state is the point, so
 * transform/opacity stay at the end values (transition/animation are
 * still restored). The baseline is carried across a following animation
 * that starts from that end state, so scaleOut() then scaleIn() ends
 * back at the authored styles rather than restoring scale(0).
 */
type StyleProp = 'transform' | 'opacity' | 'transition' | 'animation' | 'boxShadow';
type StyleValues = Record<StyleProp, string>;

interface AnimationRecord {
  saved: StyleValues;
  touched: StyleProp[];
  /** End values this animation left inline, for baseline carry-over. */
  appliedEnd: Partial<StyleValues> | null;
  active: boolean;
  timers: ReturnType<typeof setTimeout>[];
}

const animationRecords = new WeakMap<HTMLElement, AnimationRecord>();

function snapshotStyles(element: HTMLElement): StyleValues {
  return {
    transform: element.style.transform,
    opacity: element.style.opacity,
    transition: element.style.transition,
    animation: element.style.animation,
    boxShadow: element.style.boxShadow,
  };
}

function beginAnimation(element: HTMLElement, touched: StyleProp[]): AnimationRecord {
  const existing = animationRecords.get(element);
  let saved: StyleValues;
  if (existing?.active) {
    // Superseding a running animation: keep the pre-animation baseline,
    // not the intermediate styles the old animation applied.
    saved = existing.saved;
  } else if (existing?.appliedEnd) {
    // Previous animation finished and left an end state inline. If those
    // values are still in place, they are ours, not the author's, so the
    // baseline for those properties carries over; everything else is
    // re-snapshotted in case author code changed it in between.
    saved = snapshotStyles(element);
    (Object.keys(existing.appliedEnd) as StyleProp[]).forEach(prop => {
      if (element.style[prop] === existing.appliedEnd![prop]) {
        saved[prop] = existing.saved[prop];
      }
    });
  } else {
    saved = snapshotStyles(element);
  }

  existing?.timers.forEach(timer => clearTimeout(timer));
  if (existing?.active) {
    // The superseded animation will never finish, so restore the styles
    // it touched now instead of leaving e.g. a glow box-shadow behind.
    // The new animation applies its own start values synchronously.
    existing.touched.forEach(prop => {
      element.style[prop] = existing.saved[prop];
    });
  }

  const record: AnimationRecord = { saved, touched, appliedEnd: null, active: true, timers: [] };
  animationRecords.set(element, record);
  return record;
}

function isCurrent(element: HTMLElement, record: AnimationRecord): boolean {
  return record.active && animationRecords.get(element) === record;
}

/**
 * Finish an animation: restore the saved inline styles for every touched
 * property, except explicit end-state overrides ("out" animations).
 * No-ops if a newer animation has superseded this one.
 */
function finishAnimation(
  element: HTMLElement,
  record: AnimationRecord,
  endOverrides: Partial<StyleValues> = {}
): void {
  if (!isCurrent(element, record)) return;
  const appliedEnd: Partial<StyleValues> = {};
  record.touched.forEach(prop => {
    const value = endOverrides[prop] ?? record.saved[prop];
    element.style[prop] = value;
    appliedEnd[prop] = value;
  });
  record.appliedEnd = appliedEnd;
  record.active = false;
  record.timers = [];
}

function schedule(
  element: HTMLElement,
  record: AnimationRecord,
  delay: number,
  fn: () => void
): void {
  const timer = setTimeout(() => {
    if (isCurrent(element, record)) fn();
  }, Math.max(0, delay));
  record.timers.push(timer);
}

function prefersReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' &&
      matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

interface TransitionSpec {
  duration: number;
  transition: string;
  start: Partial<StyleValues>;
  /** Values applied immediately (the transition animates towards them). */
  during: Partial<StyleValues>;
  /** End-state overrides; omitted properties restore the saved styles. */
  end?: Partial<StyleValues>;
}

function runTransition(element: HTMLElement, spec: TransitionSpec): void {
  const touched = Array.from(new Set<StyleProp>([
    'transition',
    ...(Object.keys(spec.start) as StyleProp[]),
    ...(Object.keys(spec.during) as StyleProp[]),
    ...(Object.keys(spec.end ?? {}) as StyleProp[]),
  ]));
  const record = beginAnimation(element, touched);

  if (prefersReducedMotion()) {
    // Jump straight to the end state: no transition, no timers.
    finishAnimation(element, record, spec.end);
    return;
  }

  (Object.keys(spec.start) as StyleProp[]).forEach(prop => {
    element.style[prop] = spec.start[prop]!;
  });
  element.style.transition = spec.transition;

  // Force reflow so the start values take effect before transitioning.
  void element.offsetHeight;

  (Object.keys(spec.during) as StyleProp[]).forEach(prop => {
    element.style[prop] = spec.during[prop]!;
  });

  schedule(element, record, spec.duration, () => {
    finishAnimation(element, record, spec.end);
  });
}

function runKeyframes(element: HTMLElement, animation: string, totalDuration: number): void {
  const record = beginAnimation(element, ['animation']);
  if (prefersReducedMotion()) {
    finishAnimation(element, record);
    return;
  }
  // Restart the keyframes even when re-calling with the same animation
  // value: assigning the identical string is a no-op in browsers, so
  // clear it and force a reflow first.
  element.style.animation = 'none';
  void element.offsetHeight;
  element.style.animation = animation;
  schedule(element, record, totalDuration, () => {
    finishAnimation(element, record);
  });
}

// Animation methods
const animations = {
  scaleIn(this: OneKit, duration = 300): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
        start: { transform: 'scale(0)', opacity: '0' },
        during: { transform: 'scale(1)', opacity: '1' },
      });
    });
  },

  scaleOut(this: OneKit, duration = 300): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-in, opacity ${duration}ms ease-in`,
        start: { transform: 'scale(1)', opacity: '1' },
        during: { transform: 'scale(0)', opacity: '0' },
        end: { transform: 'scale(0)', opacity: '0' },
      });
    });
  },

  rotateIn(this: OneKit, duration = 500): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
        start: { transform: 'rotate(-180deg) scale(0)', opacity: '0' },
        during: { transform: 'rotate(0) scale(1)', opacity: '1' },
      });
    });
  },

  rotateOut(this: OneKit, duration = 500): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-in, opacity ${duration}ms ease-in`,
        start: { transform: 'rotate(0) scale(1)', opacity: '1' },
        during: { transform: 'rotate(180deg) scale(0)', opacity: '0' },
        end: { transform: 'rotate(180deg) scale(0)', opacity: '0' },
      });
    });
  },

  bounce(this: OneKit, duration = 1000): OneKit {
    return this.each(function() {
      runKeyframes(this as HTMLElement, `bounce ${duration}ms ease-in-out`, duration);
    });
  },

  shake(this: OneKit, duration = 500): OneKit {
    return this.each(function() {
      runKeyframes(this as HTMLElement, `shake ${duration}ms ease-in-out`, duration);
    });
  },

  slideInLeft(this: OneKit, duration = 400): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
        start: { transform: 'translateX(-100%)', opacity: '0' },
        during: { transform: 'translateX(0)', opacity: '1' },
      });
    });
  },

  slideInRight(this: OneKit, duration = 400): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
        start: { transform: 'translateX(100%)', opacity: '0' },
        during: { transform: 'translateX(0)', opacity: '1' },
      });
    });
  },

  slideInUp(this: OneKit, duration = 400): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
        start: { transform: 'translateY(100%)', opacity: '0' },
        during: { transform: 'translateY(0)', opacity: '1' },
      });
    });
  },

  slideInDown(this: OneKit, duration = 400): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
        start: { transform: 'translateY(-100%)', opacity: '0' },
        during: { transform: 'translateY(0)', opacity: '1' },
      });
    });
  },

  flip(this: OneKit, duration = 600): OneKit {
    return this.each(function() {
      runTransition(this as HTMLElement, {
        duration,
        transition: `transform ${duration}ms ease-in-out`,
        start: { transform: 'rotateY(0)' },
        during: { transform: 'rotateY(360deg)' },
      });
    });
  },

  pulse(this: OneKit, duration = 1000, iterations = 1): OneKit {
    return this.each(function() {
      runKeyframes(
        this as HTMLElement,
        `pulse ${duration}ms ease-in-out ${iterations}`,
        duration * iterations
      );
    });
  },

  glow(this: OneKit, duration = 1000, color = '#ffff00'): OneKit {
    return this.each(function() {
      const element = this as HTMLElement;
      const record = beginAnimation(element, ['boxShadow', 'transition']);
      if (prefersReducedMotion()) {
        finishAnimation(element, record);
        return;
      }
      element.style.boxShadow = `0 0 5px ${color}`;
      element.style.transition = `box-shadow ${duration}ms ease-in-out`;

      void element.offsetHeight;

      element.style.boxShadow = `0 0 20px ${color}, 0 0 30px ${color}`;

      schedule(element, record, duration, () => {
        element.style.boxShadow = `0 0 5px ${color}`;
        schedule(element, record, duration, () => {
          finishAnimation(element, record);
        });
      });
    });
  }
};

// Add CSS animations only when a document is available.
if (typeof document !== 'undefined' && !document.getElementById('onekit-animation-keyframes')) {
  const style = document.createElement('style');
  style.id = 'onekit-animation-keyframes';
  style.textContent = `
    @keyframes bounce { 0%, 20%, 53%, 80%, 100% { transform: translate3d(0, 0, 0); } 40%, 43% { transform: translate3d(0, -30px, 0); } 70% { transform: translate3d(0, -15px, 0); } 90% { transform: translate3d(0, -4px, 0); } }
    @keyframes shake { 0%, 100% { transform: translate3d(0, 0, 0); } 10%, 30%, 50%, 70%, 90% { transform: translate3d(-10px, 0, 0); } 20%, 40%, 60%, 80% { transform: translate3d(10px, 0, 0); } }
    @keyframes pulse { 0% { transform: scale(1); } 50% { transform: scale(1.1); } 100% { transform: scale(1); } }
  `;
  (document.head ?? document.documentElement)?.appendChild(style);
}

// Add animations to OneKit prototype
Object.keys(animations).forEach(name => {
  (OneKit.prototype as any)[name] = animations[name as keyof typeof animations];
});

export { animations };
