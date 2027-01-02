import { createRouter } from 'getonekit';
import { loadPost, loadPosts } from './data/posts';

/** One route table for client and server. Loaders fetch screen data
 *  before render; `mode` differs (history in the browser, memory on
 *  the server where there is no address bar). */
export function createBlogRouter(mode: 'history' | 'memory') {
  return createRouter(
    [
      { path: '/', loader: async () => ({ posts: await loadPosts() }) },
      {
        path: '/posts/:slug',
        loader: async ({ to }) => ({ post: await loadPost(to.params.slug) }),
      },
      { path: '*', loader: async () => ({ posts: await loadPosts() }) },
    ],
    { mode },
  );
}

export const router = createBlogRouter(
  typeof window === 'undefined' ? 'memory' : 'history',
);

export function go(path: string): void {
  void router.navigate(path);
}
