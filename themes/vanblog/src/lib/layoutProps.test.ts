// lib/layoutProps.ts 回归测试:评论 provider(disabled/artalk/external)配置映射与隔离。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getPostCardLayoutProps } from './layoutProps.ts';

test('getPostCardLayoutProps: disabled 时关闭评论且清空 artalk/external 配置', () => {
  const lp = getPostCardLayoutProps({
    commentsProvider: 'disabled',
    commentsConfig: { server: 'https://artalk.example.com/', customScript: '<script></script>' } as never,
  });
  assert.equal(lp.enableComment, 'false');
  assert.equal(lp.commentsProvider, 'disabled');
  assert.equal(lp.commentsServer, '');
  assert.equal(lp.commentsExternalScript, '');
});

test('getPostCardLayoutProps: artalk 模式去除 server 尾斜杠且不透传 external 脚本', () => {
  const lp = getPostCardLayoutProps({
    commentsProvider: 'artalk',
    commentsConfig: { server: 'https://artalk.example.com///', site: 'MyBlog' },
  });
  assert.equal(lp.enableComment, 'true');
  assert.equal(lp.commentsProvider, 'artalk');
  assert.equal(lp.commentsServer, 'https://artalk.example.com');
  assert.equal(lp.commentsSite, 'MyBlog');
  assert.equal(lp.commentsExternalScript, '');
});

test('getPostCardLayoutProps: external 模式提取 customScript 且不误发 artalk server', () => {
  const script = '<script src="https://giscus.app/client.js" async></script>';
  const lp = getPostCardLayoutProps({
    commentsProvider: 'external',
    commentsConfig: { customScript: `  ${script}  ` },
  });
  assert.equal(lp.enableComment, 'true');
  assert.equal(lp.commentsProvider, 'external');
  assert.equal(lp.commentsServer, '');
  assert.equal(lp.commentsExternalScript, script);
});
