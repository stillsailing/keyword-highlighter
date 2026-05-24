import './style.css';
import { createRoot, type Root } from 'react-dom/client';
import { defineContentScript, createShadowRootUi, browser } from '#imports';
import { EMPTY, fromEvent, Observable, Subject } from 'rxjs';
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

export default defineContentScript({
  matches: ['<all_urls>'],
  cssInjectionMode: 'ui',
  runAt: 'document_idle',

  async main(ctx) {
    injectHighlightStyles();

    // 用户在浮窗中确认后才把候选词条写入词库（sync 存储 → 自动同步并触发重扫高亮）。
    // 已存在同名词条时保留其原有加入时间。
    const addKeyword = async (keyword: Keyword): Promise<Keyword> => {
      const current = await userKeywordsItem.getValue();
      const existing = current.find((k) => k.term.toLowerCase() === keyword.term.toLowerCase());
      const saved: Keyword = { ...keyword, addedAt: existing?.addedAt ?? Date.now() };
      await userKeywordsItem.setValue(mergeKeywords(current, [saved]));
      return saved;
    };

    // 请求某领域(解释)/语言(翻译)的结果（切换 tag / 重新生成）。
    const requestDomain = (
      term: string,
      domain: string,
      force: boolean,
      mode: 'explain' | 'translate',
    ) => {
      browser.runtime.sendMessage({ type: 'kh:domain-request', term, domain, force, mode }).catch(() => {});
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
        case 'kh:panel-start':
          tooltip.loading(msg.term, msg.mode, lastPoint.x, lastPoint.y);
          break;
        case 'kh:panel-done':
          // 解释：作为候选，确认后才入库；翻译：直接展示、不入库。
          if (msg.mode === 'translate') tooltip.translate(msg.keyword, lastPoint.x, lastPoint.y);
          else tooltip.candidate(msg.keyword, lastPoint.x, lastPoint.y);
          break;
        case 'kh:panel-error':
          tooltip.error(msg.term, msg.message, msg.mode, lastPoint.x, lastPoint.y);
          break;
        case 'kh:domain-done':
          tooltip.mergeDomain(msg.term, msg.domain, msg.definition);
          break;
        case 'kh:domain-error':
          tooltip.domainError(msg.term, msg.domain, msg.message);
          break;
      }
    };
    browser.runtime.onMessage.addListener(onMessage);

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

    // effective$ 在加载时及每次设置/词库变化（含跨设备同步）时发出。
    // switchMap 会在开启新一轮高亮会话前，自动拆掉上一轮（分块调度 + observer），从根上避免竞态。
    const sessionSub = effective$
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
      sessionSub.unsubscribe();
      browser.runtime.onMessage.removeListener(onMessage);
    });
  },
});
