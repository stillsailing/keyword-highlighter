import { BehaviorSubject, type Observable } from 'rxjs';
import type { PanelMode } from '@/utils/messages';
import type { Keyword } from '@/utils/types';

export interface TooltipState {
  open: boolean;
  /** 解释术语 / 翻译文本。 */
  mode: PanelMode;
  keyword: Keyword | null;
  /** 当前选中的领域(解释) / 语言(翻译) tag。 */
  activeTag: string | null;
  /** 视口坐标（来自 getBoundingClientRect），配合 position: fixed 使用。 */
  x: number;
  y: number;
  /** 初次流程：分析领域 + 解释第一个领域。 */
  loading: boolean;
  /** 切换 / 重新生成某个领域的解释中。 */
  domainLoading: boolean;
  /** 失败提示。 */
  error: string | null;
  /** AI 返回的候选词条，等待用户确认是否加入词库。 */
  candidate: boolean;
}

const INITIAL: TooltipState = {
  open: false,
  mode: 'explain',
  keyword: null,
  activeTag: null,
  x: 0,
  y: 0,
  loading: false,
  domainLoading: false,
  error: null,
  candidate: false,
};

const subject = new BehaviorSubject<TooltipState>(INITIAL);
const cur = () => subject.value;
const set = (s: TooltipState) => subject.next(s);
const firstTag = (k: Keyword | null) => k?.tags?.[0] ?? null;

const sameTerm = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();

/**
 * 浮窗状态：连接「页面里的高亮点击 / AI 解释消息」与「Shadow DOM 中的 React 浮窗」。
 * 用 BehaviorSubject 持有当前值，订阅时立即拿到最新状态。
 */
export const tooltip = {
  state$: subject.asObservable() as Observable<TooltipState>,

  /** 展示一个已入库词条（解释模式）。 */
  show(keyword: Keyword, x: number, y: number) {
    set({ open: true, mode: 'explain', keyword, activeTag: firstTag(keyword), x, y, loading: false, domainLoading: false, error: null, candidate: false });
  },
  /** 展示 AI 候选词条（解释模式，带确认/重新生成、可切换领域）。 */
  candidate(keyword: Keyword, x: number, y: number) {
    set({ open: true, mode: 'explain', keyword, activeTag: firstTag(keyword), x, y, loading: false, domainLoading: false, error: null, candidate: true });
  },
  /** 展示翻译结果（翻译模式，可切换语言/重新翻译，不入库）。 */
  translate(keyword: Keyword, x: number, y: number) {
    set({ open: true, mode: 'translate', keyword, activeTag: firstTag(keyword), x, y, loading: false, domainLoading: false, error: null, candidate: false });
  },
  /** 初次加载态。 */
  loading(term: string, mode: PanelMode, x: number, y: number) {
    set({ open: true, mode, keyword: { term, definition: '' }, activeTag: null, x, y, loading: true, domainLoading: false, error: null, candidate: false });
  },
  /** 整体失败。 */
  error(term: string, message: string, mode: PanelMode, x: number, y: number) {
    set({ open: true, mode, keyword: { term, definition: '' }, activeTag: null, x, y, loading: false, domainLoading: false, error: message, candidate: false });
  },

  /** 直接切到已有解释的领域。 */
  setActiveTag(tag: string) {
    const s = cur();
    if (!s.keyword) return;
    set({ ...s, activeTag: tag, domainLoading: false, error: null });
  },
  /** 切到某领域并进入解释加载态。 */
  loadDomain(tag: string) {
    const s = cur();
    if (!s.keyword) return;
    set({ ...s, activeTag: tag, domainLoading: true, error: null });
  },
  /** 合并某领域的解释结果。 */
  mergeDomain(term: string, domain: string, definition: string) {
    const s = cur();
    if (!s.keyword || !sameTerm(s.keyword.term, term)) return;
    const explanations = { ...(s.keyword.explanations ?? {}), [domain]: definition };
    const primary = firstTag(s.keyword) ?? domain;
    const keyword: Keyword = {
      ...s.keyword,
      explanations,
      definition: explanations[primary] ?? s.keyword.definition,
    };
    set({ ...s, keyword, activeTag: domain, domainLoading: false, error: null });
  },
  domainError(term: string, _domain: string, message: string) {
    const s = cur();
    if (!s.keyword || !sameTerm(s.keyword.term, term)) return;
    set({ ...s, domainLoading: false, error: message });
  },

  hide() {
    const s = cur();
    if (s.open) set({ ...s, open: false });
  },
};
