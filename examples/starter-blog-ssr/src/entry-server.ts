// Server entry: render one URL to an HTML string.
//
// A fresh memory-mode router + SSR context per request: navigating runs
// the same guards/loaders as the client, then renderToString turns the
// matched loader data into HTML. Screens stay .okjs on the client; this
// file is the minimal server glue (h() VNodes), per the SSR docs.
import { createSSRContext, h, renderToString, setMeta } from 'getonekit';
import { createBlogRouter } from './app-router';
import type { Post } from './data/posts';

export async function render(url: string): Promise<string> {
  const router = createBlogRouter('memory');
  const match = await router.navigate(url);
  const data = (match?.data ?? {}) as { posts?: Post[]; post?: Post | null };

  const context = createSSRContext();
  setMeta(context, 'description', 'OneKit blog starter, server-rendered');

  const body = data.post
    ? h('main', {},
        h('p', {}, data.post.date),
        h('h1', {}, data.post.title),
        h('p', {}, data.post.excerpt),
        ...data.post.body.map((paragraph) => h('p', {}, paragraph)),
      )
    : h('main', {},
        h('h1', {}, 'Blog'),
        h('ul', {},
          ...(data.posts ?? []).map((post) =>
            h('li', { key: post.slug },
              h('a', { href: '/posts/' + post.slug }, post.title),
              h('p', {}, post.excerpt),
            ),
          ),
        ),
      );

  const { html } = renderToString(
    h('html', { lang: 'en' },
      h('head', {}, h('title', {}, data.post ? data.post.title : 'Blog')),
      h('body', {}, body),
    ),
    context,
  );
  router.stop();
  return html;
}
