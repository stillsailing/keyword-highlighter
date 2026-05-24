import './style.css';
import { createRoot, type Root } from 'react-dom/client';
import { defineContentScript, createShadowRootUi, browser } from '#imports';
import { BehaviorSubject, combineLatest, EMPTY, fromEvent, Observable, Subject } from 'rxjs';
import { buffer, debounceTime, filter, map, switchMap } from 'rxjs';
import {
  clearHighlights,
  dedupeRoots,
  getKeyword,
  highlight,
  highlightInChunks,
  HIGHLIGHT_CLASS,
  injectHighlightStyles,
  setKeywords,
  TERM_ATTR,
} from '@/utils/highlighter';
import { effective$, mergeKeywords, userKeywordsItem } from '@/utils/storage';
import type { ExtMessage } from '@/utils/messages';
import type { Keyword } from '@/utils/types';
import { HighlighterApp } from './HighlighterApp';
import { tooltip } from './tooltip-bus';

const SCAN_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TITLE', 'CODE', 'PRE']);

/** 采集当前视口内可见的文本，用于自动扫描（限制总长度以控制 token）。 */
function collectVisibleText(maxLen = 4000): string {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const parts: string[] = [];
  let total = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = (node as Text).parentElement;
      if (!parent || SCAN_SKIP_TAGS.has(parent.tagName) || parent.isContentEditable) {
        return NodeFilter.FILTER_REJECT;
      }
      const text = node.nodeValue?.trim();
      return text && text.length >= 2 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  let n: Node | null;
  while ((n = walker.nextNode()) && total < maxLen) {
    const range = document.createRange();
    range.selectNodeContents(n);
    const rect = range.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;
    if (rect.width === 0 && rect.height === 0) continue;
    const t = n.nodeValue!.trim().replace(/\s+/g, ' ');
    parts.push(t);
    total += t.length + 1;
  }
  return parts.join('\n').slice(0, maxLen);
}

export default defineContentScript({
  matches: ['<all_urls>'],
  cssInjectionMode: 'ui',
  runAt: 'document_idle',

  async main(ctx) {
    injectHighlightStyles();

    // 自动扫描得到的页面级临时词条（不入库）；与用户词库合并后参与高亮。
    const autoKeywords$ = new BehaviorSubject<Keyword[]>([]);

    // 用户在浮窗中确认后才把候选词条写入词库（sync 存储 → 自动同步并触发重扫高亮）。
    // 已存在同名词条时保留其原有加入时间。
    const addKeyword = async (keyword: Keyword): Promise<Keyword> => {
      const current = await userKeywordsItem.getValue();
      const existing = current.find((k) => k.term.toLowerCase() === keyword.term.toLowerCase());
      const saved: Keyword = { ...keyword, addedAt: existing?.addedAt ?? Date.now() };
      await userKeywordsItem.setValue(mergeKeywords(current, [saved]));
      return saved;
    };

    // 请求某领域的解释（切换 tag / 重新生成）。
    const requestDomain = (term: string, domain: string, force: boolean) => {
      browser.runtime.sendMessage({ type: 'kh:domain-request', term, domain, force }).catch(() => {});
    };

    // 在 Shadow DOM 中挂载 React 浮窗，使 Tailwind 样式与页面完全隔离。
    const ui = await createShadowRootUi(ctx, {
      name: 'kh-tooltip-host',
      position: 'overlay',
      anchor: 'body',
      onMount: (container): Root => {
        const root = createRoot(container);
        root.render(<HighlighterApp onAddKeyword={addKeyword} onRequestDomain={requestDomain} />);
        return root;
      },
      onRemove: (root) => root?.unmount(),
    });
    ui.mount();

    // 记录右键时的选区位置，作为 AI 浮窗的锚点（选区收起时退化为鼠标位置）。
    let lastPoint = { x: 0, y: 0 };
    const ctxSub = fromEvent<MouseEvent>(document, 'contextmenu', { capture: true }).subscribe((e) => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (rect.width || rect.height) {
          lastPoint = { x: rect.left, y: rect.bottom };
          return;
        }
      }
      lastPoint = { x: e.clientX, y: e.clientY };
    });

    // 接收 background 的 AI 解释流程消息，用浮窗展示加载/结果/错误。
    const onMessage = (message: unknown) => {
      const msg = message as ExtMessage;
      switch (msg?.type) {
        case 'kh:explain-start':
          tooltip.loading(msg.term, lastPoint.x, lastPoint.y);
          break;
        case 'kh:explain-done':
          // 仅展示候选，等用户在浮窗中点「添加到词库」才写入。
          tooltip.candidate(msg.keyword, lastPoint.x, lastPoint.y);
          break;
        case 'kh:explain-error':
          tooltip.error(msg.term, msg.message, lastPoint.x, lastPoint.y);
          break;
        case 'kh:domain-done':
          tooltip.mergeDomain(msg.term, msg.domain, msg.definition);
          break;
        case 'kh:domain-error':
          tooltip.domainError(msg.term, msg.domain, msg.message);
          break;
        case 'kh:scan-done':
          autoKeywords$.next(msg.keywords);
          break;
      }
    };
    browser.runtime.onMessage.addListener(onMessage);

    // 自动扫描：启用且开关打开时，对视口可见文本发起一次扫描（每页一次）。
    let scanned = false;
    const scanSub = effective$.subscribe(({ settings }) => {
      if (!settings.enabled || !settings.autoScan || scanned) return;
      scanned = true;
      const text = collectVisibleText();
      if (text) browser.runtime.sendMessage({ type: 'kh:scan-request', text }).catch(() => {});
    });

    // 点击高亮词 → 弹出浮窗。高亮元素仅在启用时存在，故关闭高亮时此处自然无操作。
    const clickSub = fromEvent<MouseEvent>(document, 'click', { capture: true }).subscribe((e) => {
      const target = (e.target as HTMLElement | null)?.closest?.(`.${HIGHLIGHT_CLASS}`);
      if (!(target instanceof HTMLElement)) return;
      const term = target.getAttribute(TERM_ATTR);
      const keyword = term ? getKeyword(term) : undefined;
      if (!keyword) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = target.getBoundingClientRect();
      tooltip.show(keyword, rect.left, rect.bottom);
    });

    // 合并「用户词库 + 自动扫描词条」：同名时用户词条覆盖自动词条。
    const merged$ = combineLatest([effective$, autoKeywords$]).pipe(
      map(([eff, auto]) => ({ settings: eff.settings, keywords: mergeKeywords(auto, eff.keywords) })),
    );

    // merged$ 在加载时及每次设置/词库/自动词条变化时发出。
    // switchMap 会在开启新一轮高亮会话前，自动拆掉上一轮（分块调度 + observer），从根上避免竞态。
    const sessionSub = merged$
      .pipe(
        switchMap(({ settings, keywords }) => {
          setKeywords(keywords);
          clearHighlights();
          // 不在此处隐藏浮窗：AI 解释完成会写入词条并触发本次重扫，需保留结果浮窗。
          if (!settings.enabled) return EMPTY;

          return new Observable<never>(() => {
            // 首屏：分块 + 空闲调度，避免大页面阻塞主线程。
            const cancelInitial = highlightInChunks(document.body);

            // 增量：缓冲 DOM 新增节点，突发结束 300ms 后批量处理。
            const added$ = new Subject<Node[]>();
            const observer = new MutationObserver((records) => {
              const nodes: Node[] = [];
              for (const r of records) {
                r.addedNodes.forEach((n) => {
                  if (n.nodeType === Node.ELEMENT_NODE || n.nodeType === Node.TEXT_NODE) {
                    nodes.push(n);
                  }
                });
              }
              if (nodes.length) added$.next(nodes);
            });
            const observe = () =>
              observer.observe(document.body, { childList: true, subtree: true });

            const flushSub = added$
              .pipe(
                buffer(added$.pipe(debounceTime(300))),
                map((batches) => dedupeRoots(batches.flat())),
                filter((roots) => roots.length > 0),
              )
              .subscribe((roots) => {
                observer.disconnect();
                for (const root of roots) highlight(root);
                observe();
              });

            observe();
            return () => {
              cancelInitial();
              observer.disconnect();
              flushSub.unsubscribe();
              added$.complete();
            };
          });
        }),
      )
      .subscribe();

    ctx.onInvalidated(() => {
      clickSub.unsubscribe();
      ctxSub.unsubscribe();
      scanSub.unsubscribe();
      sessionSub.unsubscribe();
      autoKeywords$.complete();
      browser.runtime.onMessage.removeListener(onMessage);
    });
  },
});
