import { OneKit } from '../core/index.js';

const animationRecords = new WeakMap();
function snapshotStyles(element) {
    return {
        transform: element.style.transform,
        opacity: element.style.opacity,
        transition: element.style.transition,
        animation: element.style.animation,
        boxShadow: element.style.boxShadow,
    };
}
function beginAnimation(element, touched) {
    const existing = animationRecords.get(element);
    let saved;
    if (existing?.active) {
        // Superseding a running animation: keep the pre-animation baseline,
        // not the intermediate styles the old animation applied.
        saved = existing.saved;
    }
    else if (existing?.appliedEnd) {
        // Previous animation finished and left an end state inline. If those
        // values are still in place, they are ours, not the author's, so the
        // baseline for those properties carries over; everything else is
        // re-snapshotted in case author code changed it in between.
        saved = snapshotStyles(element);
        Object.keys(existing.appliedEnd).forEach(prop => {
            if (element.style[prop] === existing.appliedEnd[prop]) {
                saved[prop] = existing.saved[prop];
            }
        });
    }
    else {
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
    const record = { saved, touched, appliedEnd: null, active: true, timers: [] };
    animationRecords.set(element, record);
    return record;
}
function isCurrent(element, record) {
    return record.active && animationRecords.get(element) === record;
}
/**
 * Finish an animation: restore the saved inline styles for every touched
 * property, except explicit end-state overrides ("out" animations).
 * No-ops if a newer animation has superseded this one.
 */
function finishAnimation(element, record, endOverrides = {}) {
    if (!isCurrent(element, record))
        return;
    const appliedEnd = {};
    record.touched.forEach(prop => {
        const value = endOverrides[prop] ?? record.saved[prop];
        element.style[prop] = value;
        appliedEnd[prop] = value;
    });
    record.appliedEnd = appliedEnd;
    record.active = false;
    record.timers = [];
}
function schedule(element, record, delay, fn) {
    const timer = setTimeout(() => {
        if (isCurrent(element, record))
            fn();
    }, Math.max(0, delay));
    record.timers.push(timer);
}
function prefersReducedMotion() {
    try {
        return typeof matchMedia === 'function' &&
            matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    catch {
        return false;
    }
}
function runTransition(element, spec) {
    const touched = Array.from(new Set([
        'transition',
        ...Object.keys(spec.start),
        ...Object.keys(spec.during),
        ...Object.keys(spec.end ?? {}),
    ]));
    const record = beginAnimation(element, touched);
    if (prefersReducedMotion()) {
        // Jump straight to the end state: no transition, no timers.
        finishAnimation(element, record, spec.end);
        return;
    }
    Object.keys(spec.start).forEach(prop => {
        element.style[prop] = spec.start[prop];
    });
    element.style.transition = spec.transition;
    // Force reflow so the start values take effect before transitioning.
    void element.offsetHeight;
    Object.keys(spec.during).forEach(prop => {
        element.style[prop] = spec.during[prop];
    });
    schedule(element, record, spec.duration, () => {
        finishAnimation(element, record, spec.end);
    });
}
function runKeyframes(element, animation, totalDuration) {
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
    scaleIn(duration = 300) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                start: { transform: 'scale(0)', opacity: '0' },
                during: { transform: 'scale(1)', opacity: '1' },
            });
        });
    },
    scaleOut(duration = 300) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-in, opacity ${duration}ms ease-in`,
                start: { transform: 'scale(1)', opacity: '1' },
                during: { transform: 'scale(0)', opacity: '0' },
                end: { transform: 'scale(0)', opacity: '0' },
            });
        });
    },
    rotateIn(duration = 500) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                start: { transform: 'rotate(-180deg) scale(0)', opacity: '0' },
                during: { transform: 'rotate(0) scale(1)', opacity: '1' },
            });
        });
    },
    rotateOut(duration = 500) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-in, opacity ${duration}ms ease-in`,
                start: { transform: 'rotate(0) scale(1)', opacity: '1' },
                during: { transform: 'rotate(180deg) scale(0)', opacity: '0' },
                end: { transform: 'rotate(180deg) scale(0)', opacity: '0' },
            });
        });
    },
    bounce(duration = 1000) {
        return this.each(function () {
            runKeyframes(this, `bounce ${duration}ms ease-in-out`, duration);
        });
    },
    shake(duration = 500) {
        return this.each(function () {
            runKeyframes(this, `shake ${duration}ms ease-in-out`, duration);
        });
    },
    slideInLeft(duration = 400) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                start: { transform: 'translateX(-100%)', opacity: '0' },
                during: { transform: 'translateX(0)', opacity: '1' },
            });
        });
    },
    slideInRight(duration = 400) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                start: { transform: 'translateX(100%)', opacity: '0' },
                during: { transform: 'translateX(0)', opacity: '1' },
            });
        });
    },
    slideInUp(duration = 400) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                start: { transform: 'translateY(100%)', opacity: '0' },
                during: { transform: 'translateY(0)', opacity: '1' },
            });
        });
    },
    slideInDown(duration = 400) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                start: { transform: 'translateY(-100%)', opacity: '0' },
                during: { transform: 'translateY(0)', opacity: '1' },
            });
        });
    },
    flip(duration = 600) {
        return this.each(function () {
            runTransition(this, {
                duration,
                transition: `transform ${duration}ms ease-in-out`,
                start: { transform: 'rotateY(0)' },
                during: { transform: 'rotateY(360deg)' },
            });
        });
    },
    pulse(duration = 1000, iterations = 1) {
        return this.each(function () {
            runKeyframes(this, `pulse ${duration}ms ease-in-out ${iterations}`, duration * iterations);
        });
    },
    glow(duration = 1000, color = '#ffff00') {
        return this.each(function () {
            const element = this;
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
    OneKit.prototype[name] = animations[name];
});

export { animations };
//# sourceMappingURL=animation.js.map
