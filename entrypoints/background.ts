import { defineBackground, browser } from '#imports';
import { aiCacheItem, aiConfigItem, translateLanguagesItem } from '@/utils/storage';
import { analyzeDomains, explainTerm, translateText } from '@/utils/ai';
import type { ContentMessage, ExtMessage } from '@/utils/messages';
import type { AiConfig, Keyword } from '@/utils/types';

const MENU_EXPLAIN = 'kh-explain';
const MENU_TRANSLATE = 'kh-translate';
const MAX_EXPLAIN_LEN = 200;
const MAX_TRANSLATE_LEN = 2000;
const MAX_CACHE = 400;

const domainsKey = (term: string) => `d:${term.toLowerCase()}`;
const explainKey = (term: string, domain: string) => `e:${term.toLowerCase()}:${domain.toLowerCase()}`;
const translateKey = (term: string, lang: string) => `t:${term.toLowerCase()}:${lang.toLowerCase()}`;

/** 按内容判定默认目标语言：中英混合→中文；纯中文→英文；其余→中文。 */
function detectDefaultLang(text: string): string {
  const hasCJK = /[㐀-鿿]/.test(text);
  const hasLatin = /[a-zA-Z]/.test(text);
  if (hasCJK && hasLatin) return '中文';
  if (hasCJK) return 'English';
  return '中文';
}

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener((details) => {
    browser.contextMenus.removeAll().finally(() => {
      browser.contextMenus.create({ id: MENU_EXPLAIN, title: '使用 AI 解释 “%s”', contexts: ['selection'] });
      browser.contextMenus.create({ id: MENU_TRANSLATE, title: '使用 AI 翻译 “%s”', contexts: ['selection'] });
    });
    if (details.reason === 'install') {
      browser.runtime.openOptionsPage().catch(() => {});
    }
  });

  // onClicked 必须在顶层注册，确保 SW 重启后仍生效。
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id == null) return;
    const term = (info.selectionText ?? '').trim().replace(/\s+/g, ' ');
    if (!term) return;
    if (info.menuItemId === MENU_EXPLAIN) void explain(term, tab.id);
    else if (info.menuItemId === MENU_TRANSLATE) void translate(term, tab.id);
  });

  // content 请求某领域/语言的结果（切换 tag 或重新生成）。
  browser.runtime.onMessage.addListener((message, sender) => {
    const msg = message as ContentMessage;
    if (msg?.type !== 'kh:domain-request' || sender.tab?.id == null) return;
    if (msg.mode === 'translate') void domainResult(msg.term, msg.domain, sender.tab.id, !!msg.force, 'translate');
    else void domainResult(msg.term, msg.domain, sender.tab.id, !!msg.force, 'explain');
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
    if (term.length > MAX_EXPLAIN_LEN) {
      send({ type: 'kh:panel-error', term, mode: 'explain', message: '选区过长，请选择更短的词或短语' });
      return;
    }
    send({ type: 'kh:panel-start', term, mode: 'explain' });
    try {
      const cfg = await aiConfigItem.getValue();
      const tags = await resolveDomains(term, cfg);
      const first = tags[0];
      const definition = await cached(explainKey(term, first), false, () => explainTerm(term, cfg, first));
      const keyword: Keyword = { term, definition, tags, explanations: { [first]: definition } };
      send({ type: 'kh:panel-done', keyword, mode: 'explain' });
    } catch (e) {
      send({ type: 'kh:panel-error', term, mode: 'explain', message: (e as Error).message });
    }
  }

  async function translate(term: string, tabId: number) {
    const send = sender(tabId);
    if (term.length > MAX_TRANSLATE_LEN) {
      send({ type: 'kh:panel-error', term, mode: 'translate', message: '选区过长，请选择更短的文本' });
      return;
    }
    send({ type: 'kh:panel-start', term, mode: 'translate' });
    try {
      const cfg = await aiConfigItem.getValue();
      const target = detectDefaultLang(term);
      const langs = await translateLanguagesItem.getValue();
      const tags = [...new Set([target, ...langs])]; // 默认语言置首
      const translation = await cached(translateKey(term, target), false, () => translateText(term, target, cfg));
      const keyword: Keyword = { term, definition: translation, tags, explanations: { [target]: translation } };
      send({ type: 'kh:panel-done', keyword, mode: 'translate' });
    } catch (e) {
      send({ type: 'kh:panel-error', term, mode: 'translate', message: (e as Error).message });
    }
  }

  async function domainResult(term: string, domain: string, tabId: number, force: boolean, mode: 'explain' | 'translate') {
    const send = sender(tabId);
    try {
      const cfg = await aiConfigItem.getValue();
      const definition =
        mode === 'translate'
          ? await cached(translateKey(term, domain), force, () => translateText(term, domain, cfg))
          : await cached(explainKey(term, domain), force, () => explainTerm(term, cfg, domain));
      send({ type: 'kh:domain-done', term, domain, definition });
    } catch (e) {
      send({ type: 'kh:domain-error', term, domain, message: (e as Error).message });
    }
  }

  function sender(tabId: number) {
    return (m: ExtMessage) => browser.tabs.sendMessage(tabId, m).catch(() => {});
  }
});

/** 限制缓存条目数，超出时丢弃最早写入的若干条。 */
function capCache(cache: Record<string, string>): Record<string, string> {
  const keys = Object.keys(cache);
  if (keys.length <= MAX_CACHE) return cache;
  const trimmed = { ...cache };
  for (const k of keys.slice(0, keys.length - MAX_CACHE)) delete trimmed[k];
  return trimmed;
}
