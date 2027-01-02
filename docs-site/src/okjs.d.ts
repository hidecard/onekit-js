// Type declarations for .okjs single-file components. The Vite plugin
// (getonekit/vite) compiles each .okjs file to a component definition
// module; the default export is that definition. content.okjs also
// has named data exports, which are consumed from inside App.okjs
// (transpiled, not type-checked by tsc) — see README.
declare module '*.okjs' {
  const component: Record<string, unknown>;
  export default component;
}
