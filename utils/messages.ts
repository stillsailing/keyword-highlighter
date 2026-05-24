import type { Keyword } from './types';

/** background → content：AI 解释流程的状态推送。 */
export type ExtMessage =
  | { type: 'kh:explain-start'; term: string }
  | { type: 'kh:explain-done'; keyword: Keyword }
  | { type: 'kh:explain-error'; term: string; message: string }
  | { type: 'kh:domain-done'; term: string; domain: string; definition: string }
  | { type: 'kh:domain-error'; term: string; domain: string; message: string };

/** content → background：请求某领域的解释（force 时强制绕过缓存重新生成）。 */
export type ContentMessage = {
  type: 'kh:domain-request';
  term: string;
  domain: string;
  force?: boolean;
};
