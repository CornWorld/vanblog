import type { Element } from "hast";

/**
 * hast 元素的类名读写。hast 里类名有两个合法写法:`class`(字符串)和
 * `className`(数组,也可能是字符串),remark/rehype 插件两种都会产。写回时
 * 沿用元素原来的键,不另起第二个——两个键并存时序列化只会留下一个。
 */

export function classList(node: Element): string[] {
  const props = node.properties;
  const fromArray = Array.isArray(props.className)
    ? props.className.map(String)
    : typeof props.className === "string"
      ? props.className.split(/\s+/)
      : [];
  const fromString = typeof props.class === "string" ? props.class.split(/\s+/) : [];
  return [...fromArray, ...fromString].map((c) => c.trim()).filter(Boolean);
}

export function hasClass(node: Element, name: string): boolean {
  return classList(node).includes(name);
}

/** 追加一个类名;已经有的不重复加。 */
export function addClass(node: Element, name: string): void {
  const classes = classList(node);
  if (classes.includes(name)) return;
  classes.push(name);
  const props = node.properties;
  if (Array.isArray(props.className)) props.className = classes;
  else if ("className" in props) props.className = classes.join(" ");
  if (!("className" in props) || "class" in props) props.class = classes.join(" ");
}
