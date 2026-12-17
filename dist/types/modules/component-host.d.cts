import type { ComponentInstance, ComponentProps } from './component.cjs';
export interface ComponentHost {
    activate: (component: ComponentInstance) => void;
    destroy: (component: ComponentInstance) => void;
    updateComponentProps: (component: ComponentInstance, nextProps: ComponentProps) => Element | null;
}
export declare function registerComponentHost(next: ComponentHost): void;
export declare function getComponentHost(): ComponentHost;
