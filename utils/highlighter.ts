import { compileMatcher, findMatches, type CompiledMatcher } from './matcher';
import type { Keyword } from './types';

export const HIGHLIGHT_CLASS = 'kh-highlight';
export const TERM_ATTR = 'data-kh-term';

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TITLE']);

let matcher: CompiledMatcher | null = null;

export function setKeywords(keywords: Keyword[]) {
  matcher = compileMatcher(keywords);
}

export function getKeyword(term: string): Keyword | undefined {
  return matcher?.lookup.get(term.toLowerCase());
}

/** 注入高亮样式（位于页面而非 Shadow DOM 中，故用 !important 抵抗站点样式覆盖）。 */
export function injectHighlightStyles() {
  const id = 'kh-highlight-style';
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = `
    @keyframes kh-appear {
      from { background-color: rgba(99, 102, 241, 0.4); }
      to { background-color: rgba(99, 102, 241, 0); }
    }
    .${HIGHLIGHT_CLASS} {
      all: unset;
      cursor: pointer !important;
      text-decoration: underline dotted !important;
      text-decoration-thickness: 2px !important;
      text-underline-offset: 2px !important;
      text-decoration-color: #6366f1 !important;
      border-radius: 2px;
      animation: kh-appear 600ms ease-out;
    }
    .${HIGHLIGHT_CLASS}:hover {
      background-color: rgba(99, 102, 241, 0.14) !important;
      text-decoration-color: #4f46e5 !important;
    }
    @media (prefers-reduced-motion: reduce) {
      .${HIGHLIGHT_CLASS} { animation: none; }
    }
  `;
  (document.head ?? document.documentElement).appendChild(style);
}

function collectTextNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = (node as Text).parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      if (parent.isContentEditable) return NodeFilter.FILTER_REJECT;
      if (parent.closest(`.${HIGHLIGHT_CLASS}`)) return NodeFilter.FILTER_REJECT;
      const value = node.nodeValue;
      if (!value || !value.trim()) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) nodes.push(n as Text);
  return nodes;
}

function highlightTextNode(node: Text) {
  if (!matcher) return;
  const text = node.nodeValue!;
  const ranges = findMatches(text, matcher);
  if (ranges.length === 0) return;

  const frag = document.createDocumentFragment();
  let cursor = 0;
  for (const { start, end, keyword } of ranges) {
    if (start < cursor) continue; // 跳过与上一处重叠的匹配
    if (start > cursor) frag.appendChild(document.createTextNode(text.slice(cursor, start)));
    const mark = document.createElement('mark');
    mark.className = HIGHLIGHT_CLASS;
    mark.setAttribute(TERM_ATTR, keyword.term);
    mark.textContent = text.slice(start, end);
    frag.appendChild(mark);
    cursor = end;
  }
  if (cursor < text.length) frag.appendChild(document.createTextNode(text.slice(cursor)));
  node.parentNode?.replaceChild(frag, node);
}

/** 在指定根节点下扫描并高亮所有匹配的关键词（同步，适合增量的小批量节点）。 */
export function highlight(root: Node = document.body) {
  if (!matcher || !root) return;
  for (const node of collectTextNodes(root)) highlightTextNode(node);
}

const scheduleIdle = (cb: () => void): number =>
  typeof requestIdleCallback !== 'undefined' ? requestIdleCallback(cb) : (setTimeout(cb, 0) as unknown as number);
const cancelIdle = (handle: number) =>
  typeof cancelIdleCallback !== 'undefined' ? cancelIdleCallback(handle) : clearTimeout(handle);

/**
 * 首屏全页高亮：先一次性收集文本节点，再分块（默认每块 150 个）在空闲帧里处理，
 * 避免大页面阻塞主线程。返回一个取消函数，用于中途打断（如设置变化时）。
 */
export function highlightInChunks(root: Node = document.body, chunkSize = 150): () => void {
  if (!matcher || !root) return () => {};
  const nodes = collectTextNodes(root);
  let i = 0;
  let handle: number | null = null;

  const run = () => {
    const end = Math.min(i + chunkSize, nodes.length);
    for (; i < end; i++) {
      if (nodes[i].isConnected) highlightTextNode(nodes[i]);
    }
    handle = i < nodes.length ? scheduleIdle(run) : null;
  };

  handle = scheduleIdle(run);
  return () => {
    if (handle != null) cancelIdle(handle);
  };
}

/**
 * 把一批新增节点收敛为最小的高亮根集合：转成元素、去重、并剔除被其它节点包含的后代，
 * 避免对同一棵子树重复遍历。
 */
export function dedupeRoots(nodes: Node[]): Element[] {
  const els: Element[] = [];
  for (const n of nodes) {
    const el = n.nodeType === Node.TEXT_NODE ? n.parentElement : (n as Element);
    if (el && el.isConnected) els.push(el);
  }
  const unique = [...new Set(els)];
  return unique.filter((el) => !unique.some((other) => other !== el && other.contains(el)));
}

/** 还原所有高亮，把 <mark> 替换回纯文本。 */
export function clearHighlights(root: ParentNode = document.body) {
  if (!root) return;
  root.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((el) => {
    el.replaceWith(document.createTextNode(el.textContent ?? ''));
  });
  (root as Element).normalize?.();
}
