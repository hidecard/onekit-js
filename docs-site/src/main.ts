// Application entrypoint — the one .ts file the .okjs compiler
// contract requires. A .okjs file is a component, not an entrypoint:
// something has to import the root component and mount it, and that
// something is this file (same pattern as examples/okjs-counter).
// All application code lives in .okjs files: App.okjs (shell),
// content.okjs (documentation data) and components/*.okjs
// (live playgrounds). This file only imports styles and mounts App.
import { create, destroy, mount, register } from 'getonekit/components';
import App from './App.okjs';
import './style.css';

register('DocsApp', App as never);
const host = document.querySelector('#app');
if (!host) throw new Error('OneKit docs mount point #app was not found');
host.replaceChildren();
const instance = create('DocsApp');
if (!instance) throw new Error('DocsApp component could not be created');
mount(instance, host);

if (import.meta.hot) {
  import.meta.hot.dispose(() => destroy(instance));
}
