import { defineBackground, browser } from '#imports';
import { aiCacheItem, aiConfigItem } from '@/utils/storage';
import { analyzeDomains, discoverKeywords, explainTerm } from '@/utils/ai';
import type { ContentMessage, ExtMessage } from '@/utils/messages';
import type { AiConfig, Keyword } from '@/utils/types';

const MENU_EXPLAIN = 'kh-explain';
const MAX_TERM_LEN = 200;
const MAX_CACHE = 400;

const domainsKey = (term: string) => `d:${term.toLowerCase()}`;
const explainKey = (term: string, domain: string) => `e:${term.toLowerCase()}:${domain.toLowerCase()}`;

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener((details) => {
    browser.contextMenus.removeAll().finally(() => {
      browser.contextMenus.create({ id: MENU_EXPLAIN, title: '使用 AI 解释 “%s”', contexts: ['selection'] });
    });
    if (details.reason === 'install') {
      browser.runtime.openOptionsPage().catch(() => {});
    }
  });

  // onClicked 必须在顶层注册，确保 SW 重启后仍生效。
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== MENU_EXPLAIN || tab?.id == null) return;
    const term = (info.selectionText ?? '').trim().replace(/\s+/g, ' ');
    if (term) void explain(term, tab.id);
  });

  // 切换领域 tag 或重新生成。
  browser.runtime.onMessage.addListener((message, sender) => {
    const msg = message as ContentMessage;
    if (sender.tab?.id == null) return;
    if (msg?.type === 'kh:domain-request') {
      void explainDomain(msg.term, msg.domain, sender.tab.id, !!msg.force);
    } else if (msg?.type === 'kh:scan-request') {
      void scan(msg.text, sender.tab.id);
    }
  });

  async function getCached(key: string): Promise<string | undefined> {
    return (await aiCacheItem.getValue())[key];
  }
  async function putCached(key: string, value: string) {
    const cache = await aiCacheItem.getValue();
    await aiCacheItem.setValue(capCache({ ...cache, [key]: value }));
  }
  async function cached(key: string, force: boolean, produce: () => Promise<string>): Promise<string> {
    if (!force) {
      const hit = await getCached(key);
      if (hit) return hit;
    }
    const value = await produce();
    await putCached(key, value);
    return value;
  }

  async function resolveDomains(term: string, cfg: AiConfig): Promise<string[]> {
    const hit = await getCached(domainsKey(term));
    if (hit) {
      try {
        const arr = JSON.parse(hit);
        if (Array.isArray(arr) && arr.length) return arr;
      } catch {
        /* ignore */
      }
    }
    const domains = await analyzeDomains(term, cfg);
    await putCached(domainsKey(term), JSON.stringify(domains));
    return domains;
  }

  async function explain(term: string, tabId: number) {
    const send = sender(tabId);
    if (term.length > MAX_TERM_LEN) {
      send({ type: 'kh:explain-error', term, message: '选区过长，请选择更短的词或短语' });
      return;
    }
    send({ type: 'kh:explain-start', term });
    try {
      const cfg = await aiConfigItem.getValue();
      const tags = await resolveDomains(term, cfg);
      const first = tags[0];
      const definition = await cached(explainKey(term, first), false, () => explainTerm(term, cfg, first));
      const keyword: Keyword = { term, definition, tags, explanations: { [first]: definition } };
      send({ type: 'kh:explain-done', keyword });
    } catch (e) {
      send({ type: 'kh:explain-error', term, message: (e as Error).message });
    }
  }

  async function explainDomain(term: string, domain: string, tabId: number, force: boolean) {
    const send = sender(tabId);
    try {
      const cfg = await aiConfigItem.getValue();
      const definition = await cached(explainKey(term, domain), force, () => explainTerm(term, cfg, domain));
      send({ type: 'kh:domain-done', term, domain, definition });
    } catch (e) {
      send({ type: 'kh:domain-error', term, domain, message: (e as Error).message });
    }
  }

  // 自动扫描：对可见文本提取值得解释的术语；按文本哈希缓存，未配置 Key 则静默跳过。
  async function scan(text: string, tabId: number) {
    if (!text.trim()) return;
    try {
      const cfg = await aiConfigItem.getValue();
      if (!cfg.apiKey) return;
      const key = `disc:${hashText(text)}`;
      const hit = await getCached(key);
      let keywords: Keyword[];
      if (hit) {
        keywords = JSON.parse(hit) as Keyword[];
      } else {
        keywords = await discoverKeywords(text, cfg);
        await putCached(key, JSON.stringify(keywords));
      }
      if (keywords.length) sender(tabId)({ type: 'kh:scan-done', keywords });
    } catch {
      /* 自动扫描失败时静默 */
    }
  }

  function sender(tabId: number) {
    return (m: ExtMessage) => browser.tabs.sendMessage(tabId, m).catch(() => {});
  }
});

/** djb2 字符串哈希，用作可见文本的缓存键。 */
function hashText(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** 限制缓存条目数，超出时丢弃最早写入的若干条。 */
function capCache(cache: Record<string, string>): Record<string, string> {
  const keys = Object.keys(cache);
  if (keys.length <= MAX_CACHE) return cache;
  const trimmed = { ...cache };
  for (const k of keys.slice(0, keys.length - MAX_CACHE)) delete trimmed[k];
  return trimmed;
}
