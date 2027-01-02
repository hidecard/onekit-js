import { create, destroy, mount, register } from 'getonekit';
import LoginPage from './pages/LoginPage.okjs';
import ItemsPage from './pages/ItemsPage.okjs';
import { router } from './app-router';
import './style.css';

register('LoginPage', LoginPage);
register('ItemsPage', ItemsPage);

let current: ReturnType<typeof create> = null;

router.subscribeMatched((matched) => {
  if (current) destroy(current);
  const name = matched?.route.path === '/items' ? 'ItemsPage' : 'LoginPage';
  current = create(name);
  if (current) mount(current, '#app');
});

await router.start();
