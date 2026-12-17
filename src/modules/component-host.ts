/* OneKit style: a tiny host registry breaks the component <-> vdom import cycle.
   The vdom renderer only needs to activate, update, and destroy component
   instances it encounters; the component module registers those operations
   when it loads. A component instance can only exist after the component
   module has loaded, so the host is always registered before first use. */

import type { ComponentInstance, ComponentProps } from './component';

export interface ComponentHost {
  activate: (component: ComponentInstance) => void;
  destroy: (component: ComponentInstance) => void;
  updateComponentProps: (component: ComponentInstance, nextProps: ComponentProps) => Element | null;
}

let host: ComponentHost | null = null;

export function registerComponentHost(next: ComponentHost): void {
  host = next;
}

export function getComponentHost(): ComponentHost {
  if (!host) {
    throw new Error('OneKit component host is not registered; import the component module before rendering component vnodes.');
  }
  return host;
}
