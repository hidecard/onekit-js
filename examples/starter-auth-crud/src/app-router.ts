import { createRouter } from 'getonekit';
import { auth } from './stores/app';

/** Routes are data: a path, plus guards. /items is protected — a guard
 *  returning a path redirects there instead of committing the match. */
export const router = createRouter(
  [
    { path: '/', beforeEnter: () => (auth.$state.user ? '/items' : '/login') },
    {
      path: '/login',
      beforeEnter: () => (auth.$state.user ? '/items' : true),
    },
    {
      path: '/items',
      beforeEnter: () => (auth.$state.user ? true : '/login'),
    },
    { path: '*', beforeEnter: () => '/' },
  ],
  { mode: 'history' },
);

export function go(path: string): void {
  void router.navigate(path);
}
