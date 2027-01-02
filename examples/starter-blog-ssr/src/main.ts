import { create, destroy, mount, register } from 'getonekit';
import PostListPage from './pages/PostListPage.okjs';
import PostDetailPage from './pages/PostDetailPage.okjs';
import { router } from './app-router';
import './style.css';

register('PostListPage', PostListPage);
register('PostDetailPage', PostDetailPage);

let current: ReturnType<typeof create> = null;

router.subscribeMatched((matched) => {
  if (current) destroy(current);
  const isDetail = matched?.route.path === '/posts/:slug';
  // Loader data arrives as props: the screen renders with its data.
  current = create(
    isDetail ? 'PostDetailPage' : 'PostListPage',
    (matched?.data as Record<string, unknown>) ?? {},
  );
  if (current) mount(current, '#app');
});

await router.start();
