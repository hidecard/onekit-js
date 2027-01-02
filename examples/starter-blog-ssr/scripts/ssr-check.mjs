// After `npm run build`: render list + detail on the server and
// fail loudly if loader data did not reach the HTML.
import { render } from '../dist-server/entry-server.js';

const list = await render('/');
const detail = await render('/posts/loaders-before-render');

for (const [name, html, needle] of [
  ['list', list, 'Hello, OneKit'],
  ['detail', detail, 'Load data in the route loader'],
]) {
  if (!html.includes(needle)) {
    console.error(`SSR check failed: ${name} HTML is missing "${needle}"`);
    process.exit(1);
  }
  console.log(`--- SSR ${name} (${html.length} bytes) ---`);
  console.log(html);
}
console.log('SSR check passed: loader data rendered on the server.');
