// OneKit - Modern JavaScript Framework
// Main entry point with tree-shaking friendly exports

// Core systems
export * from './core/index';
export * from './core/di';
export * from './core/plugin';

// Feature modules
export * from './modules/component';
export * from './modules/reactive';
export * from './modules/ergonomics';
export { createElement, render, patch, patch as vdomPatch } from './modules/vdom';
export * from './modules/animation';
export { request, get, post, put, del, API, patch as apiPatch } from './modules/api';
export * from './modules/router';
export * from './modules/file-routes';
export * from './modules/storage';
export * from './modules/utils';
export * from './modules/a11y';
export * from './modules/store';
export * from './modules/query';
export * from './modules/forms';
export * from './modules/ssr';
export * from './modules/ssr-data';
export * from './modules/prerender';
export * from './modules/isr';
export * from './modules/deployment';
export * from './modules/rsc';
export * from './modules/server';
export * from './modules/edge';
export * from './modules/server-data';
export * from './modules/sqlite';
export * from './modules/postgres';
export * from './modules/mysql';
export * from './modules/mongodb';
export * from './modules/redis-rate-limit';
export * from './modules/environment';
export * from './modules/head';
export * from './modules/template';
export * from './testing';
export * from './okjs';
export { OneKitWebComponent, registerWebComponent } from './modules/web-components';
export { okjs, component, h, jsx, jsxDEV, Fragment, createJSXElement } from './modules/jsx';
export type {
  JSXKey, JSXChild, JSXChildren, JSXRef, JSXEventHandler, JSXStyle, HTMLAttributes,
  AnchorHTMLAttributes, ButtonHTMLAttributes, InputHTMLAttributes, TextareaHTMLAttributes,
  SelectHTMLAttributes, OptionHTMLAttributes, FormHTMLAttributes, LabelHTMLAttributes,
  ImgHTMLAttributes, MediaHTMLAttributes, VideoHTMLAttributes, SourceHTMLAttributes,
  TrackHTMLAttributes, LinkHTMLAttributes, MetaHTMLAttributes, ScriptHTMLAttributes,
  TableCellHTMLAttributes, DetailsHTMLAttributes, DialogHTMLAttributes, ProgressHTMLAttributes,
  MeterHTMLAttributes, CanvasHTMLAttributes, IframeHTMLAttributes, FieldsetHTMLAttributes,
  OutputHTMLAttributes, TimeHTMLAttributes, DataHTMLAttributes, QuoteHTMLAttributes,
  InsDelHTMLAttributes, LiHTMLAttributes, OlHTMLAttributes, MapHTMLAttributes, AreaHTMLAttributes,
  ObjectHTMLAttributes, EmbedHTMLAttributes, ColHTMLAttributes, SVGAttributes,
  JSXIntrinsicElements, FunctionComponent, JSXElementType, ComponentPropsWithChildren, JSXDevSource,
} from './modules/jsx';
export { jsx as jsxRuntime, jsxs, jsxDEV as jsxRuntimeDEV } from './jsx-runtime';

// Version info
export const VERSION = '3.2.1';
