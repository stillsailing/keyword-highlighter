import type { Keyword } from './types';

/** background → content：AI 解释流程的状态推送。 */
export type ExtMessage =
  | { type: 'kh:explain-start'; term: string }
  | { type: 'kh:explain-done'; keyword: Keyword }
  | { type: 'kh:explain-error'; term: string; message: string }
  | { type: 'kh:domain-done'; term: string; domain: string; definition: string }
  | { type: 'kh:domain-error'; term: string; domain: string; message: string }
  | { type: 'kh:scan-done'; keywords: Keyword[] };

/** content → background：解释请求 / 页面可见文本的自动扫描请求。 */
export type ContentMessage =
  | { type: 'kh:domain-request'; term: string; domain: string; force?: boolean }
  | { type: 'kh:scan-request'; text: string };
