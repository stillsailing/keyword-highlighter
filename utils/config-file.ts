import type { Keyword, KeywordConfigFile, Settings } from './types';

/** 将用户词条与设置导出为可下载的配置文件 JSON 文本。 */
export function exportConfig(keywords: Keyword[], settings: Settings): string {
  const data: KeywordConfigFile = { version: 1, settings, keywords };
  return JSON.stringify(data, null, 2);
}

export interface ParsedConfig {
  keywords: Keyword[];
  settings?: Partial<Settings>;
}

/** 解析并校验导入的配置文件文本，返回干净的词条与（可选）设置。 */
export function parseConfig(text: string): ParsedConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('不是合法的 JSON 文件');
  }

  // 同时兼容 { keywords: [...] } 与裸数组 [...] 两种格式。
  const list = Array.isArray(raw)
    ? raw
    : (raw as KeywordConfigFile | null)?.keywords;
  if (!Array.isArray(list)) {
    throw new Error('缺少 keywords 数组');
  }

  const keywords: Keyword[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const term = String((item as Keyword).term ?? '').trim();
    const definition = String((item as Keyword).definition ?? '').trim();
    if (!term || !definition) continue;
    const entry: Keyword = { term, definition };
    const { category, link, addedAt, tags, explanations } = item as Keyword;
    if (category) entry.category = String(category).trim();
    if (link) entry.link = String(link).trim();
    if (typeof addedAt === 'number') entry.addedAt = addedAt;
    if (Array.isArray(tags)) {
      const cleaned = tags.map((t) => String(t).trim()).filter(Boolean);
      if (cleaned.length) entry.tags = cleaned;
    }
    if (explanations && typeof explanations === 'object') {
      const e: Record<string, string> = {};
      for (const [domain, text] of Object.entries(explanations)) {
        if (text) e[domain] = String(text);
      }
      if (Object.keys(e).length) entry.explanations = e;
    }
    keywords.push(entry);
  }

  if (keywords.length === 0) {
    throw new Error('未找到任何有效词条（每条需包含 term 与 definition）');
  }

  const settings = !Array.isArray(raw)
    ? (raw as KeywordConfigFile).settings
    : undefined;

  return { keywords, settings };
}

/** 触发浏览器下载一个文本文件。 */
export function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
