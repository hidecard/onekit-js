// Accessibility Helpers Module
import { errorHandler } from '../core/error-handler';

interface AriaAttributes {
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-expanded'?: boolean;
  'aria-hidden'?: boolean;
  'aria-live'?: 'off' | 'polite' | 'assertive';
  'aria-atomic'?: boolean;
  'aria-relevant'?: string;
  'aria-busy'?: boolean;
  'aria-disabled'?: boolean;
  'aria-required'?: boolean;
  'aria-invalid'?: boolean;
  'aria-haspopup'?: boolean | 'menu' | 'listbox' | 'tree' | 'grid' | 'dialog';
  'aria-controls'?: string;
  'aria-activedescendant'?: string;
  'aria-autocomplete'?: 'none' | 'inline' | 'list' | 'both';
  'aria-readonly'?: boolean;
  'aria-multiselectable'?: boolean;
  'aria-valuemin'?: number;
  'aria-valuemax'?: number;
  'aria-valuenow'?: number;
  'aria-valuetext'?: string;
  'aria-orientation'?: 'horizontal' | 'vertical';
  'aria-level'?: number;
  'aria-posinset'?: number;
  'aria-setsize'?: number;
  'aria-sort'?: 'none' | 'ascending' | 'descending' | 'other';
  'aria-pressed'?: boolean | 'mixed';
  'aria-checked'?: boolean | 'mixed';
  'aria-selected'?: boolean | 'mixed';
  'role'?: string;
  tabindex?: number;
}

interface AccessibilityValidationResult {
  errors: string[];
  warnings: string[];
}

export function setAriaAttributes(element: Element, attributes: AriaAttributes): void {
  try {
    for (const [attr, value] of Object.entries(attributes)) {
      if (value === null || value === undefined) {
        element.removeAttribute(attr);
      } else {
        element.setAttribute(attr, String(value));
      }
    }
  } catch (error) {
    errorHandler(error, 'setAriaAttributes');
  }
}

export function announce(message: string, priority: 'polite' | 'assertive' = 'polite'): void {
  try {
    let announcer = document.getElementById('onekit-a11y-announcer');
    if (!announcer) {
      announcer = document.createElement('div');
      announcer.id = 'onekit-a11y-announcer';
      announcer.setAttribute('aria-live', priority);
      announcer.setAttribute('aria-atomic', 'true');
      announcer.style.position = 'absolute';
      announcer.style.left = '-10000px';
      announcer.style.width = '1px';
      announcer.style.height = '1px';
      announcer.style.overflow = 'hidden';
      document.body.appendChild(announcer);
    }

    announcer.setAttribute('aria-live', priority);
    announcer.textContent = message;
  } catch (error) {
    errorHandler(error, 'announce');
  }
}

const FOCUSABLE_SELECTOR =
  'button, [href], input, select, textarea, summary, ' +
  '[contenteditable]:not([contenteditable="false"]), ' +
  '[tabindex]:not([tabindex="-1"])';

/** Active traps, innermost last; only the innermost handles Tab. */
const activeTraps: object[] = [];

function isElementHidden(element: Element): boolean {
  let node: Element | null = element;
  while (node) {
    if (node.hasAttribute('hidden') || node.hasAttribute('inert')) return true;
    if (node.getAttribute('aria-hidden') === 'true') return true;
    try {
      const view: Window | null | undefined = node.ownerDocument?.defaultView;
      const style = view?.getComputedStyle(node);
      if (style && style.display === 'none') return true;
      // Visibility is inherited but overridable, so only the element's
      // own computed value decides; display:none on any ancestor hides.
      if (node === element && style &&
          (style.visibility === 'hidden' || style.visibility === 'collapse')) {
        return true;
      }
    } catch {
      // Computed style unavailable; attribute checks above still apply.
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Currently tabbable descendants, in true tab order (positive tabindex
 * first, then DOM order). Queried fresh on every call: a snapshot taken
 * when the trap was created goes stale as soon as the dialog content
 * changes, and it must exclude disabled/hidden controls that can never
 * receive focus.
 */
function getFocusableElements(container: Element): HTMLElement[] {
  const candidates = Array.from(
    container.querySelectorAll(FOCUSABLE_SELECTOR)
  ) as HTMLElement[];
  return candidates
    .map((element, index) => ({ element, index }))
    .filter(({ element }) => {
      if (element.tabIndex < 0) return false;
      if ((element as HTMLButtonElement).disabled || element.hasAttribute('disabled')) return false;
      if (element.tagName === 'INPUT' &&
          (element as HTMLInputElement).type.toLowerCase() === 'hidden') return false;
      return !isElementHidden(element);
    })
    .sort((a, b) => {
      const aTab = a.element.tabIndex > 0 ? a.element.tabIndex : Number.POSITIVE_INFINITY;
      const bTab = b.element.tabIndex > 0 ? b.element.tabIndex : Number.POSITIVE_INFINITY;
      return aTab !== bTab ? aTab - bTab : a.index - b.index;
    })
    .map(({ element }) => element);
}

export function trapFocus(container: Element): () => void {
  try {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const trapToken = {};
    let addedTabIndex = false;
    let released = false;

    const focusContainer = (): void => {
      const target = container as HTMLElement;
      if (!target.hasAttribute('tabindex')) {
        target.setAttribute('tabindex', '-1');
        addedTabIndex = true;
      }
      target.focus();
    };

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Tab') return;
      // Only the innermost active trap reacts (nested dialogs).
      if (activeTraps[activeTraps.length - 1] !== trapToken) return;

      // Re-query on each Tab so added/removed/disabled/hidden controls
      // are reflected immediately.
      const focusable = getFocusableElements(container);
      if (focusable.length === 0) {
        e.preventDefault();
        focusContainer();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);

      if (activeIndex === -1) {
        // Focus is outside the trap (or on a non-tabbable element inside
        // it): pull it back in instead of letting Tab escape.
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && activeIndex === 0) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && activeIndex === focusable.length - 1) {
        e.preventDefault();
        first.focus();
      }
    }

    // Listen on the document (capture) rather than the container: when
    // focus is outside the container, a container listener never sees the
    // Tab keydown and cannot pull focus back.
    activeTraps.push(trapToken);
    document.addEventListener('keydown', handleKeyDown, true);

    const initial = getFocusableElements(container);
    if (initial.length > 0) {
      initial[0].focus();
    } else {
      focusContainer();
    }

    return () => {
      if (released) return;
      released = true;
      document.removeEventListener('keydown', handleKeyDown, true);
      const index = activeTraps.indexOf(trapToken);
      if (index !== -1) activeTraps.splice(index, 1);
      if (addedTabIndex && container.getAttribute('tabindex') === '-1') {
        container.removeAttribute('tabindex');
      }
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  } catch (error) {
    errorHandler(error, 'trapFocus');
    return () => {};
  }
}

export function makeFocusable(element: Element): void {
  try {
    element.setAttribute('tabindex', '0');
  } catch (error) {
    errorHandler(error, 'makeFocusable');
  }
}

export function makeUnfocusable(element: Element): void {
  try {
    element.setAttribute('tabindex', '-1');
  } catch (error) {
    errorHandler(error, 'makeUnfocusable');
  }
}

export function skipToContent(targetId: string): void {
  try {
    const target = document.getElementById(targetId);
    if (target) {
      // A plain <main>/<div> is not focusable, so focus() would silently
      // do nothing and keyboard/screen-reader users would stay at the
      // skip link. Make it programmatically focusable first (the
      // standard tabindex="-1" skip-target pattern, kept afterwards).
      const nativelyFocusable = target.matches(
        'a[href], button, input, select, textarea, [tabindex], ' +
        '[contenteditable]:not([contenteditable="false"])'
      );
      if (!nativelyFocusable) {
        target.setAttribute('tabindex', '-1');
      }
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView();
      }
    }
  } catch (error) {
    errorHandler(error, 'skipToContent');
  }
}

export function createSkipLink(href: string, text: string = 'Skip to main content'): HTMLAnchorElement {
  try {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = text;
    link.className = 'skip-link';
    link.style.cssText = `
      position: absolute;
      top: -40px;
      left: 6px;
      background: #000;
      color: #fff;
      padding: 8px;
      text-decoration: none;
      z-index: 100;
      transition: top 0.3s;
    `;

    link.addEventListener('focus', () => {
      link.style.top = '6px';
    });

    link.addEventListener('blur', () => {
      link.style.top = '-40px';
    });

    return link;
  } catch (error) {
    errorHandler(error, 'createSkipLink');
    return document.createElement('a');
  }
}

export function manageTabOrder(container: Element, enabled: boolean = true): void {
  try {
    const focusableElements = container.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );

    focusableElements.forEach(element => {
      if (enabled) {
        if (element.hasAttribute('data-original-tabindex')) {
          element.setAttribute('tabindex', element.getAttribute('data-original-tabindex')!);
          element.removeAttribute('data-original-tabindex');
        }
      } else {
        if (!element.hasAttribute('data-original-tabindex')) {
          element.setAttribute('data-original-tabindex', element.getAttribute('tabindex') || '0');
        }
        element.setAttribute('tabindex', '-1');
      }
    });
  } catch (error) {
    errorHandler(error, 'manageTabOrder');
  }
}

export function createLandmarks(): void {
  try {
    // Ensure common landmarks exist
    const landmarks = [
      { id: 'main', role: 'main', selector: 'main, [role="main"]' },
      { id: 'navigation', role: 'navigation', selector: 'nav, [role="navigation"]' },
      { id: 'banner', role: 'banner', selector: 'header, [role="banner"]' },
      { id: 'contentinfo', role: 'contentinfo', selector: 'footer, [role="contentinfo"]' }
    ];

    landmarks.forEach(({ id, role, selector }) => {
      const element = document.querySelector(selector);
      if (!element) return;
      // Never overwrite an existing id (other code may link to it), and
      // never duplicate an id another element already owns. The role is
      // still added when missing.
      if (!element.id && !document.getElementById(id)) {
        element.id = id;
      }
      if (!element.hasAttribute('role')) {
        element.setAttribute('role', role);
      }
    });
  } catch (error) {
    errorHandler(error, 'createLandmarks');
  }
}

export function validateAccessibility(element: Element): AccessibilityValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    // Include the root element itself, not only its descendants:
    // validateAccessibility(img) / (input) / (h3) used to check nothing.
    const collect = (selector: string): Element[] => {
      const descendants = Array.from(element.querySelectorAll(selector));
      return element.matches(selector) ? [element, ...descendants] : descendants;
    };

    // Check for alt text on images
    collect('img').forEach(img => {
      if (!img.hasAttribute('alt')) {
        errors.push('Image missing alt attribute');
      }
    });

    // Check for labels on form inputs. Labels are matched by comparing
    // htmlFor values directly instead of interpolating the id into a
    // selector, which threw (or matched the wrong node) for ids
    // containing quotes or other selector syntax.
    const labelTargets = new Set<string>();
    const labelRoots: ParentNode[] = [element];
    if (element.isConnected && element.ownerDocument) {
      labelRoots.push(element.ownerDocument);
    }
    labelRoots.forEach(root => {
      root.querySelectorAll('label').forEach(label => {
        if (label.htmlFor) labelTargets.add(label.htmlFor);
      });
    });
    if (element.tagName === 'LABEL' && (element as HTMLLabelElement).htmlFor) {
      labelTargets.add((element as HTMLLabelElement).htmlFor);
    }

    collect('input, select, textarea').forEach(input => {
      if (input.tagName === 'INPUT' &&
          (input as HTMLInputElement).type.toLowerCase() === 'hidden') {
        return;
      }
      const hasLabel =
        (input.id !== '' && labelTargets.has(input.id)) ||
        input.closest('label') !== null ||
        input.hasAttribute('aria-label') ||
        input.hasAttribute('aria-labelledby');
      if (!hasLabel) {
        warnings.push('Form input may be missing a label');
      }
    });

    // Check for heading hierarchy
    let lastLevel = 0;
    collect('h1, h2, h3, h4, h5, h6').forEach(heading => {
      const level = parseInt(heading.tagName.charAt(1));
      if (level - lastLevel > 1) {
        warnings.push('Heading hierarchy may be broken');
      }
      lastLevel = level;
    });

    // Check for color contrast (basic check)
    if (collect('[style*="color"], [style*="background"]').length > 0) {
      warnings.push('Manual color contrast check recommended for styled elements');
    }

  } catch (error) {
    errorHandler(error, 'validateAccessibility');
  }

  return { errors, warnings };
}
