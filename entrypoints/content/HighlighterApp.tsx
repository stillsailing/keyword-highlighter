import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { GripHorizontal, Plus, RefreshCw, X } from 'lucide-react';
import { HIGHLIGHT_CLASS } from '@/utils/highlighter';
import { formatAddedAt } from '@/utils/format';
import type { Keyword } from '@/utils/types';
import { tooltip, type TooltipState } from './tooltip-bus';

const TOOLTIP_WIDTH = 320;
const MARGIN = 12;

const INITIAL: TooltipState = {
  open: false,
  keyword: null,
  activeTag: null,
  x: 0,
  y: 0,
  loading: false,
  domainLoading: false,
  error: null,
  candidate: false,
};

export function HighlighterApp({
  onAddKeyword,
  onRequestDomain,
}: {
  onAddKeyword: (keyword: Keyword) => Promise<Keyword>;
  onRequestDomain: (term: string, domain: string, force: boolean) => void;
}) {
  const [state, setState] = useState<TooltipState>(INITIAL);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  // 滚动位移：浮窗保持 fixed，用 transform 跟随页面滚动（不参与 left/top 过渡）。
  const [scrollOffset, setScrollOffset] = useState({ x: 0, y: 0 });
  const scrollBase = useRef({ x: 0, y: 0 });
  // 首次定位不做过渡（避免从角落滑入）；之后切换词条时才启用位移动画。
  const canTransition = useRef(false);

  useEffect(() => {
    const sub = tooltip.state$.subscribe(setState);
    return () => sub.unsubscribe();
  }, []);

  // 点击外部或按 Esc 关闭；滚动时浮窗跟随页面一起移动。
  useEffect(() => {
    if (!state.open) {
      canTransition.current = false;
      return;
    }
    const onClick = (e: MouseEvent) => {
      const path = e.composedPath();
      const insideTooltip = !!cardRef.current && path.includes(cardRef.current);
      const onHighlight = path.some(
        (el) => el instanceof HTMLElement && el.classList?.contains(HIGHLIGHT_CLASS),
      );
      if (!insideTooltip && !onHighlight) tooltip.hide();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && tooltip.hide();
    // 锚点是点击时的视口坐标；页面滚动后，按滚动量反向平移使浮窗贴住原文。
    const onScroll = () => {
      setScrollOffset({
        x: -(window.scrollX - scrollBase.current.x),
        y: -(window.scrollY - scrollBase.current.y),
      });
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [state.open]);

  // 根据点击位置摆放浮窗，并做视口边界收敛。切换词条会重置位置与滚动基准（拖拽只是临时的）。
  useLayoutEffect(() => {
    if (!state.open) return;
    const cardHeight = cardRef.current?.offsetHeight ?? 160;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = Math.min(state.x, vw - TOOLTIP_WIDTH - MARGIN);
    left = Math.max(MARGIN, left);
    let top = state.y + 8;
    if (top + cardHeight > vh - MARGIN) top = Math.max(MARGIN, state.y - cardHeight - 16);
    setPos({ left, top });
    scrollBase.current = { x: window.scrollX, y: window.scrollY };
    setScrollOffset({ x: 0, y: 0 });
    const raf = requestAnimationFrame(() => {
      canTransition.current = true;
    });
    return () => cancelAnimationFrame(raf);
  }, [state.open, state.x, state.y]);

  if (!state.open || !state.keyword) return null;
  const { keyword, activeTag, loading, domainLoading, error, candidate } = state;
  const tags = keyword.tags ?? [];
  const activeExplanation =
    (activeTag && keyword.explanations?.[activeTag]) || keyword.definition;
  const loadingText = loading ? 'AI 分析领域中…' : 'AI 解释中…';

  const confirmAdd = async () => {
    setSaving(true);
    try {
      const saved = await onAddKeyword(keyword);
      // 入库成功 → 转为普通已收录视图（带加入时间，去掉确认按钮）。
      tooltip.show(saved, state.x, state.y);
    } catch {
      tooltip.error(keyword.term, '添加失败，请重试', state.x, state.y);
    } finally {
      setSaving(false);
    }
  };

  // 切换领域：已有解释直接切换，否则按需请求并进入加载态。
  const selectTag = (tag: string) => {
    if (tag === activeTag && !error) return;
    if (keyword.explanations?.[tag]) {
      tooltip.setActiveTag(tag);
    } else {
      tooltip.loadDomain(tag);
      onRequestDomain(keyword.term, tag, false);
    }
  };

  // 重新生成：强制重算当前领域的解释。
  const regenerate = () => {
    if (!activeTag) return;
    tooltip.loadDomain(activeTag);
    onRequestDomain(keyword.term, activeTag, true);
  };

  // 拖拽手柄：临时改变浮窗位置（按下时基于当前位置跟随指针移动）。
  const onDragStart = (e: ReactPointerEvent) => {
    if (!pos) return;
    e.preventDefault();
    const start = { mx: e.clientX, my: e.clientY, left: pos.left, top: pos.top };
    setDragging(true);
    const onMove = (ev: globalThis.PointerEvent) => {
      setPos({ left: start.left + (ev.clientX - start.mx), top: start.top + (ev.clientY - start.my) });
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // 候选态展示底部操作（重新生成/添加到词库）；初次分析中除外。
  const showFooter = candidate && !loading;

  return (
    <div
      ref={cardRef}
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        width: TOOLTIP_WIDTH,
        visibility: pos ? 'visible' : 'hidden',
        // transform 跟随滚动、即时生效（不列入 transition）；为 0 时不设，避免干扰入场动画。
        transform:
          scrollOffset.x || scrollOffset.y
            ? `translate(${scrollOffset.x}px, ${scrollOffset.y}px)`
            : undefined,
        transition: dragging || !canTransition.current ? 'none' : 'left 200ms ease, top 200ms ease',
      }}
      className="kh-pop fixed z-2147483647 rounded-xl border border-slate-200 bg-white shadow-2xl ring-1 ring-black/5"
    >
      {/* 顶部居中的拖拽手柄。 */}
      <button
        onPointerDown={onDragStart}
        aria-label="拖动浮窗"
        title="拖动"
        className="absolute left-1/2 top-0.5 -translate-x-1/2 cursor-grab touch-none rounded p-0.5 text-slate-300 transition hover:text-slate-500 active:cursor-grabbing"
      >
        <GripHorizontal size={16} />
      </button>

      <div className="flex items-start gap-2 border-b border-slate-100 px-4 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold text-slate-900">{keyword.term}</div>
          {keyword.category && tags.length === 0 && !loading && !error && (
            <span className="mt-1 inline-block rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-medium text-indigo-600">
              {keyword.category}
            </span>
          )}
        </div>
        <button
          onClick={() => tooltip.hide()}
          aria-label="关闭"
          className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
        >
          <X size={16} />
        </button>
      </div>

      {/* 领域 tag：点击切换不同领域的解释。 */}
      {tags.length > 0 && !loading && (
        <div className="flex flex-wrap gap-1 px-4 pt-2.5">
          {tags.map((tag) => (
            <button
              key={tag}
              onClick={() => selectTag(tag)}
              className={`rounded-full px-2 py-0.5 text-xs font-medium transition ${
                tag === activeTag
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      )}

      <div className="px-4 py-3">
        {loading || domainLoading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <span className="kh-spin inline-block h-4 w-4 rounded-full border-2 border-slate-300 border-t-indigo-600" />
            {loadingText}
          </div>
        ) : error ? (
          <p className="text-sm leading-relaxed text-red-600">{error}</p>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-slate-700">{activeExplanation}</p>
            {keyword.link && (
              <a
                href={keyword.link}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-700 hover:underline"
              >
                了解更多 →
              </a>
            )}
            {!candidate && keyword.addedAt && (
              <p className="mt-2 text-right text-xs text-slate-400">
                加入于 {formatAddedAt(keyword.addedAt)}
              </p>
            )}
          </>
        )}
      </div>

      {showFooter && (
        <div className="flex items-center justify-end gap-1.5 border-t border-slate-100 px-4 py-2">
          <button
            onClick={regenerate}
            disabled={saving || domainLoading}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw size={13} />
            重新生成
          </button>
          <button
            onClick={confirmAdd}
            disabled={saving || domainLoading}
            className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            <Plus size={14} />
            {saving ? '添加中…' : '添加到词库'}
          </button>
        </div>
      )}
    </div>
  );
}
