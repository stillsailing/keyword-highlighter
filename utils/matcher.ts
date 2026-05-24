import type { Keyword } from './types';

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 判断词条是否完全由 ASCII 字符组成（需要做单词边界校验，避免命中子串）。 */
export const isAsciiTerm = (t: string) => /^[\x20-\x7E]+$/.test(t);

const isWordChar = (ch: string | undefined) => !!ch && /[A-Za-z0-9_]/.test(ch);

export interface CompiledMatcher {
  regex: RegExp;
  /** term（小写）-> Keyword，用于回查解释。 */
  lookup: Map<string, Keyword>;
}

/**
 * 将词库编译为一个全局、忽略大小写的正则。
 * 词条按长度降序排列，保证优先匹配更长的词（如 "CI/CD" 优先于 "CI"）。
 */
export function compileMatcher(keywords: Keyword[]): CompiledMatcher | null {
  const lookup = new Map<string, Keyword>();
  for (const kw of keywords) {
    const term = kw.term?.trim();
    if (term) lookup.set(term.toLowerCase(), kw);
  }
  if (lookup.size === 0) return null;

  const pattern = [...lookup.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');

  return { regex: new RegExp(`(?:${pattern})`, 'gi'), lookup };
}

export interface MatchRange {
  start: number;
  end: number;
  keyword: Keyword;
}

/** 在一段文本中找出所有合法匹配（ASCII 词条需满足单词边界）。 */
export function findMatches(text: string, matcher: CompiledMatcher): MatchRange[] {
  const ranges: MatchRange[] = [];
  matcher.regex.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = matcher.regex.exec(text))) {
    const matched = m[0];
    const start = m.index;
    const end = start + matched.length;
    if (isAsciiTerm(matched)) {
      // 仅当该词左右都不是字母/数字时才算独立单词，避免 "api" 命中 "rapidly"。
      if (isWordChar(text[start - 1]) || isWordChar(text[end])) continue;
    }
    const keyword = matcher.lookup.get(matched.toLowerCase());
    if (keyword) ranges.push({ start, end, keyword });
  }
  return ranges;
}
