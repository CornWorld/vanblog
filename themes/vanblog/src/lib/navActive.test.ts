// vendor/navbar/active.ts、layout.ts 的回归测试:上游 __tests__/navBarActive.spec.ts、
// navSiteNameLayout.spec.ts 里纯逻辑的部分,改写成 node:test。逻辑文件拷自上游,这里守
// 「搬运没搬坏」;另有一组源码级断言,守三个消费方确实接上了同一套当前项模型。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  NAV_ITEM_CURRENT_CLASS,
  NAV_ITEM_CURRENT_FILL_CLASS,
  SIDE_BAR_ITEM_CURRENT_CLASS,
  describeNavItem,
  describeNavLink,
  describeNavMenu,
  isExternalNavHref,
  isHomeListingPath,
  isNavHrefActive,
  normalizeNavPath,
  withNavCurrentClass,
} from '../vendor/navbar/active.ts';
import type { MenuItem } from '../vendor/NavBar.ts';
import {
  NAV_BAR_ROW_CLASS,
  NAV_DESKTOP_MIN_WIDTH_PX,
  NAV_SITE_NAME_ATTR,
  NAV_SITE_NAME_CENTER_TOLERANCE_PX,
  NAV_SITE_NAME_DESKTOP,
  NAV_SITE_NAME_DESKTOP_CLASS,
  NAV_SITE_NAME_MOBILE,
  NAV_SITE_NAME_MOBILE_CLASS,
  boxCenterX,
  isCenteredOnViewport,
  leftoverColumnCenterX,
  viewportCenterX,
} from '../vendor/navbar/layout.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** BaseLayout.astro 的默认导航(href 一致)。 */
const defaultMenu: MenuItem[] = [
  { id: 0, name: '首页', value: '/', level: 0 },
  { id: 1, name: '归档', value: '/archive', level: 0 },
  { id: 2, name: '时间轴', value: '/timeline', level: 0 },
  { id: 3, name: '标签', value: '/tag', level: 0 },
  { id: 4, name: '分类', value: '/category', level: 0 },
  { id: 5, name: '友链', value: '/link', level: 0 },
  { id: 6, name: '关于', value: '/about', level: 0 },
];

test('路径归一:去查询串、hash、尾斜杠、origin,解码', () => {
  assert.equal(normalizeNavPath('/tag/?x=1#top'), '/tag');
  assert.equal(normalizeNavPath('/tag/'), '/tag');
  assert.equal(normalizeNavPath('/'), '/');
  assert.equal(normalizeNavPath(''), '/');
  assert.equal(normalizeNavPath('https://example.com/about'), '/about');
  assert.equal(normalizeNavPath('/category/C%2B%2B'), '/category/C++');
  assert.equal(normalizeNavPath('tag'), '/tag');
});

test('当前项判定:首页含分页,其余按带 / 边界的前缀匹配', () => {
  for (const p of ['/', '/page/2', '/page/2/']) assert.equal(isHomeListingPath(p), true, p);
  assert.equal(isHomeListingPath('/tag'), false);
  assert.equal(isNavHrefActive('/', '/'), true);
  assert.equal(isNavHrefActive('/', '/page/3'), true);
  assert.equal(isNavHrefActive('/', '/tag'), false);
  assert.equal(isNavHrefActive('/', '/post/1'), false);
  assert.equal(isNavHrefActive('/', '/page'), false);
  assert.equal(isNavHrefActive('/tag', '/tag'), true);
  assert.equal(isNavHrefActive('/tag', '/tag/javascript'), true);
  assert.equal(isNavHrefActive('/category', '/category/foo'), true);
  assert.equal(isNavHrefActive('/about', '/about-me'), false); // 不能只按字符串前缀
  assert.equal(isNavHrefActive('/ta', '/tag'), false);
});

test('外链永不算当前页', () => {
  assert.equal(isExternalNavHref('https://github.com/Mereithhh/vanblog'), true);
  assert.equal(isNavHrefActive('https://github.com/Mereithhh/vanblog', '/'), false);
  const link = describeNavLink('https://example.com', '/');
  assert.equal(link.current, false);
  assert.equal(link.ariaCurrent, undefined);
  assert.equal(link.currentClass, '');
});

test('非当前项:不加类、不出 aria-current;当前项按变体加对应类', () => {
  assert.equal(withNavCurrentClass('nav-item ua', false), 'nav-item ua');
  assert.ok(withNavCurrentClass('nav-item ua', true).includes(NAV_ITEM_CURRENT_CLASS));
  assert.ok(withNavCurrentClass('side-bar-item', true, 'sidebar').includes(SIDE_BAR_ITEM_CURRENT_CLASS));
  assert.ok(withNavCurrentClass('dropdown', true, 'fill').includes(NAV_ITEM_CURRENT_FILL_CLASS));
  const home = describeNavLink('/', '/page/2');
  assert.equal(home.current, true);
  assert.equal(home.ariaCurrent, 'page');
  assert.equal(home.currentClass, NAV_ITEM_CURRENT_CLASS);
});

test('默认导航:每条默认路由恰好一项 aria-current="page"', () => {
  const cases = [
    ['/', '首页'],
    ['/page/2', '首页'],
    ['/archive', '归档'],
    ['/tag', '标签'],
    ['/tag/js', '标签'],
    ['/category', '分类'],
    ['/category/随笔', '分类'],
    ['/timeline', '时间轴'],
    ['/link', '友链'],
    ['/about', '关于'],
  ];
  for (const [currentPath, name] of cases) {
    const items = describeNavMenu(defaultMenu, currentPath);
    const current = items.filter((item) => item.ariaCurrent === 'page');
    assert.equal(current.length, 1, `${currentPath}: ${current.map((c) => c.name)}`);
    assert.equal(current[0].name, name, currentPath);
    assert.equal(current[0].currentClass, NAV_ITEM_CURRENT_CLASS, currentPath);
    for (const item of items) {
      if (item.name === name) continue;
      assert.equal(item.current, false, `${currentPath}: ${item.name}`);
      assert.equal(item.ariaCurrent, undefined, `${currentPath}: ${item.name}`);
      assert.equal(item.currentClass, '', `${currentPath}: ${item.name}`);
    }
  }
});

test('文章页:默认导航全都不标当前', () => {
  const items = describeNavMenu(defaultMenu, '/post/hello');
  assert.ok(items.every((item) => item.current === false && item.ariaCurrent === undefined));
});

test('带子菜单:aria-current 落在最具体的子项,父项只给视觉选中态', () => {
  const nested: MenuItem[] = [
    { id: 0, name: '首页', value: '/', level: 0 },
    {
      id: 1,
      name: '分类',
      value: '/category',
      level: 0,
      children: [
        { id: 11, name: '随笔', value: '/category/随笔', level: 1 },
        { id: 12, name: '技术', value: '/category/技术', level: 1 },
      ],
    },
  ];
  const [home, category] = describeNavMenu(nested, '/category/技术');
  assert.equal(home.current, false);
  assert.equal(category.current, true);
  assert.equal(category.ariaCurrent, undefined);
  assert.equal(category.currentClass, NAV_ITEM_CURRENT_CLASS);
  const [essay, tech] = category.children ?? [];
  assert.equal(essay.current, false);
  assert.equal(tech.current, true);
  assert.equal(tech.ariaCurrent, 'page');
  assert.equal(tech.currentClass, NAV_ITEM_CURRENT_FILL_CLASS);

  const parentOnly = describeNavItem(nested[1], '/category');
  assert.equal(parentOnly.current, true);
  assert.equal(parentOnly.ariaCurrent, 'page');
  assert.ok(parentOnly.children?.every((c) => c.current === false));
});

test('分类子栏:只选中的那一项算当前', () => {
  const current = describeNavLink('/category/随笔', '/category/随笔');
  const other = describeNavLink('/category/技术', '/category/随笔');
  assert.equal(current.ariaCurrent, 'page');
  assert.equal(other.current, false);
});

test('源码接线:桌面项、分类子栏、移动抽屉都接同一套模型', () => {
  const item = read('../vendor/NavBarItem.tsx');
  const nav = read('../vendor/NavBar.tsx');
  const mobile = read('../vendor/NavBarMobile.tsx');
  const chrome = read('../vendor/NavChrome.tsx');
  assert.match(item, /describeNavItem/);
  assert.match(item, /aria-current=\{state\.ariaCurrent\}/);
  assert.match(item, /withNavCurrentClass/);
  assert.match(item, /currentPath/);
  assert.match(nav, /currentPath=\{asPath\}/);
  assert.match(nav, /describeNavLink/);
  assert.match(nav, /aria-current=\{state\.ariaCurrent\}/);
  assert.match(nav, /withNavCurrentClass/);
  assert.match(mobile, /describeNavMenu/);
  assert.match(mobile, /aria-current=\{state\.ariaCurrent\}/);
  assert.match(mobile, /withNavCurrentClass/);
  assert.match(mobile, /"sidebar"/);
  // currentPath 是页面注入的 prop(上游是 useRouter().asPath,本主题没有客户端路由)
  assert.match(chrome, /currentPath=\{currentPath\}/);
  assert.doesNotMatch(nav + mobile + item, /from "next\/router"/);
  assert.match(read('../layouts/BaseLayout.astro'), /currentPath=\{Astro\.url\.pathname\}/);
});

test('样式:三个选中态类和常驻下划线规则都在', () => {
  const css = read('../styles/vendor/upstream-globals.css');
  assert.match(css, /\.nav-item-current\s*\{/);
  assert.match(css, /\.nav-item-current-fill\s*\{/);
  assert.match(css, /\.side-bar-item-current\s*\{/);
  assert.match(css, /\.nav-item-current\.ua:before/);
  assert.equal(NAV_ITEM_CURRENT_CLASS, 'nav-item-current');
  assert.equal(NAV_ITEM_CURRENT_FILL_CLASS, 'nav-item-current-fill');
  assert.equal(SIDE_BAR_ITEM_CURRENT_CLASS, 'side-bar-item-current');
});

test('移动端站点名居中:几何工具按整行宽度算,不按汉堡/按钮之间剩下的那一列', () => {
  assert.equal(viewportCenterX(390), 195);
  assert.equal(boxCenterX({ x: 175, width: 40 }), 195);
  assert.equal(NAV_SITE_NAME_CENTER_TOLERANCE_PX, 8);
  assert.equal(isCenteredOnViewport(195, 390), true);
  assert.equal(isCenteredOnViewport(195 + NAV_SITE_NAME_CENTER_TOLERANCE_PX, 390), true);
  assert.equal(isCenteredOnViewport(195 + NAV_SITE_NAME_CENTER_TOLERANCE_PX + 1, 390), false);
  const leftover = leftoverColumnCenterX({ leadingWidth: 56, viewportWidth: 390, trailingWidth: 100 });
  assert.equal(leftover, 56 + (390 - 56 - 100) / 2);
  assert.notEqual(leftover, viewportCenterX(390));
  assert.equal(isCenteredOnViewport(leftover, 390), false);
});

test('移动端站点名:标记用绝对居中类,旧的 translateX(30px) 偏移已移除;样式表被引入', () => {
  assert.equal(NAV_BAR_ROW_CLASS, 'nav-bar-row');
  assert.equal(NAV_SITE_NAME_MOBILE_CLASS, 'nav-site-name-mobile');
  assert.equal(NAV_SITE_NAME_DESKTOP_CLASS, 'nav-site-name-desktop');
  assert.equal(NAV_SITE_NAME_MOBILE, 'mobile');
  assert.equal(NAV_SITE_NAME_DESKTOP, 'desktop');
  assert.equal(NAV_DESKTOP_MIN_WIDTH_PX, 768);
  const nav = read('../vendor/NavBar.tsx');
  assert.match(nav, /NAV_BAR_ROW_CLASS/);
  assert.match(nav, /NAV_SITE_NAME_MOBILE_CLASS/);
  assert.match(nav, /NAV_SITE_NAME_DESKTOP_CLASS/);
  assert.match(nav, new RegExp(`${NAV_SITE_NAME_ATTR}=\\{NAV_SITE_NAME_MOBILE\\}`));
  assert.match(nav, new RegExp(`${NAV_SITE_NAME_ATTR}=\\{NAV_SITE_NAME_DESKTOP\\}`));
  assert.match(nav, /nav-action ml-auto/);
  assert.doesNotMatch(nav, /translateX\(30px\)/);
  const layoutCss = read('../styles/vendor/site-name-layout.css');
  assert.match(layoutCss, /\.nav-site-name-mobile\s*\{/);
  assert.match(layoutCss, /left:\s*50%/);
  assert.match(layoutCss, /translateX\(-50%\)/);
  assert.match(layoutCss, /position:\s*absolute/);
  assert.match(layoutCss, /\.nav-bar-row\s*\{[^}]*position:\s*relative/);
  assert.match(layoutCss, new RegExp(`@media \\(min-width:\\s*${NAV_DESKTOP_MIN_WIDTH_PX}px\\)`));
  assert.match(layoutCss, /\.nav-site-name-mobile\s*\{[\s\S]*display:\s*none/);
  assert.match(read('../styles/global.css'), /@import "\.\/vendor\/site-name-layout\.css"/);
});
