// 上游 14d38643(#583 友链页导语/申请说明、关于页标题可配置)的回归测试。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_ABOUT_TITLE,
  DEFAULT_FRIEND_LINK_INTRO,
  interpolatePageCopy,
  renderFriendLinkApplyContent,
  resolvePageCopy,
} from '../vendor/pageCopy.ts';

test('resolvePageCopy: 空值或纯空白回落默认文案,非空返回原值', () => {
  assert.equal(resolvePageCopy(undefined, DEFAULT_ABOUT_TITLE), DEFAULT_ABOUT_TITLE);
  assert.equal(resolvePageCopy('', DEFAULT_ABOUT_TITLE), DEFAULT_ABOUT_TITLE);
  assert.equal(resolvePageCopy('   \n\t ', DEFAULT_FRIEND_LINK_INTRO), DEFAULT_FRIEND_LINK_INTRO);
  assert.equal(resolvePageCopy('关于本站', DEFAULT_ABOUT_TITLE), '关于本站');
});

test('interpolatePageCopy: 替换 siteName/description/siteDesc/url/logo 占位符', () => {
  const out = interpolatePageCopy(
    '站名={{ siteName }}, 简介={{description}}/{{siteDesc}}, 地址={{url}}, 头像={{logo}}',
    {
      siteName: 'DemoBlog',
      description: 'Notes',
      url: 'https://blog.example.com',
      logo: 'https://blog.example.com/logo.svg',
    },
  );
  assert.equal(
    out,
    '站名=DemoBlog, 简介=Notes/Notes, 地址=https://blog.example.com, 头像=https://blog.example.com/logo.svg',
  );
});

test('renderFriendLinkApplyContent: 默认模板与自定义模板均正确插值', () => {
  const vars = {
    siteName: 'DemoBlog',
    description: 'Notes',
    url: 'https://blog.example.com',
    logo: 'https://blog.example.com/logo.svg',
  };
  const fallback = renderFriendLinkApplyContent('', vars);
  assert.ok(fallback.includes('**[申领要求]**'));
  assert.ok(fallback.includes('> 名称： DemoBlog<br/>'));
  assert.ok(fallback.includes('[https://blog.example.com](https://blog.example.com)'));

  const custom = renderFriendLinkApplyContent('欢迎交换 {{siteName}} 友链', vars);
  assert.equal(custom, '欢迎交换 DemoBlog 友链');
});
