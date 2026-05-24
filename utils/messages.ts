import type { Keyword } from './types';

/** 浮窗模式：解释术语 / 翻译文本。 */
export type PanelMode = 'explain' | 'translate';

/**
 * background → content：浮窗流程的状态推送。
 * panel-* 为初次结果；domain-* 为切换/重算单个领域(解释)或语言(翻译)的结果。
 */
export type ExtMessage =
  | { type: 'kh:panel-start'; term: string; mode: PanelMode }
  | { type: 'kh:panel-done'; keyword: Keyword; mode: PanelMode }
  | { type: 'kh:panel-error'; term: string; message: string; mode: PanelMode }
  | { type: 'kh:domain-done'; term: string; domain: string; definition: string }
  | { type: 'kh:domain-error'; term: string; domain: string; message: string };

/** content → background：请求某领域/语言的结果（force 时强制绕过缓存）。 */
export type ContentMessage = {
  type: 'kh:domain-request';
  term: string;
  domain: string;
  force?: boolean;
  mode: PanelMode;
};
