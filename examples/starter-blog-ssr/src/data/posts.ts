export type Post = {
  slug: string;
  title: string;
  date: string;
  excerpt: string;
  body: string[];
};

const POSTS: Post[] = [
  {
    slug: 'hello-onekit',
    title: 'Hello, OneKit',
    date: '2027-01-02',
    excerpt: 'One .okjs file holds state, methods and template — change state, the UI follows.',
    body: [
      'A .okjs file has two blocks: a script block with state and methods, and a template block with the HTML.',
      'When state changes, only the parts of the template that read it update. You never query the DOM or rewrite it by hand.',
    ],
  },
  {
    slug: 'loaders-before-render',
    title: 'Load data in the route loader',
    date: '2027-01-02',
    excerpt: 'Fetch in the loader, not after the screen appears — the page renders with its data.',
    body: [
      'Each route in this starter declares a loader. The list loader returns every post; the detail loader reads the slug param and returns one post.',
      'The same loader functions run on the server (src/entry-server.ts), so the server-rendered HTML and the client screen share one data path.',
    ],
  },
  {
    slug: 'server-rendering',
    title: 'Server rendering with renderToString',
    date: '2027-01-02',
    excerpt: 'renderToString turns a VNode tree into HTML in Node, one SSR context per request.',
    body: [
      'The server entry creates a memory-mode router, navigates to the requested path so guards and loaders run, then renders the matched data to an HTML string.',
      'Run npm run build, then npm run ssr:check to see the rendered list and detail HTML without a browser.',
    ],
  },
];

/** Simulated async data source — swap for fetch('/api/posts') etc.
 *  Loaders call these, on the client and on the server alike. */
export async function loadPosts(): Promise<Post[]> {
  return POSTS;
}

export async function loadPost(slug: string): Promise<Post | null> {
  return POSTS.find((post) => post.slug === slug) ?? null;
}
