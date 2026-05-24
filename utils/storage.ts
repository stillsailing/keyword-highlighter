import { storage } from '#imports';
import { combineLatest, Observable } from 'rxjs';
import { map, shareReplay } from 'rxjs';
import type { AiConfig, Keyword, Settings } from './types';

/** WXT storage item 的最小接口（同时满足 React Hook 与 RxJS 的消费）。 */
export interface StorageLike<T> {
  getValue(): Promise<T>;
  setValue(value: T): Promise<void>;
  watch(cb: (newValue: T) => void): () => void;
  fallback: T;
}

/**
 * 使用 `sync:` 存储区域 —— 对应 browser.storage.sync。
 * 浏览器登录同一账号（Chrome 同步 / Firefox Sync）时，配置会自动跨设备、跨浏览器同步。
 *
 * 注意：sync 区域单条目上限约 8KB、总量约 100KB，词库较大时需留意上限。
 */

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
};

export const settingsItem = storage.defineItem<Settings>('sync:settings', {
  fallback: DEFAULT_SETTINGS,
});

export const userKeywordsItem = storage.defineItem<Keyword[]>('sync:userKeywords', {
  fallback: [],
});

export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-chat',
};

// 使用 `sync:` 区域：AI 配置（含 API Key）随浏览器账号同步、跨设备迁移。
export const aiConfigItem = storage.defineItem<AiConfig>('sync:aiConfig', {
  fallback: DEFAULT_AI_CONFIG,
});

// 翻译面板中可选的目标语言（随账号同步）。
export const DEFAULT_TRANSLATE_LANGUAGES = ['中文', 'English', '日本語'];
export const translateLanguagesItem = storage.defineItem<string[]>('sync:translateLanguages', {
  fallback: DEFAULT_TRANSLATE_LANGUAGES,
});

// AI 解释结果缓存（term 小写 -> 解释）。本地存储，避免重复调用接口；不需要跨设备同步。
export const aiCacheItem = storage.defineItem<Record<string, string>>('local:aiCache', {
  fallback: {},
});

/** 以 term（小写）为键合并词条，extra 覆盖 base 中的同名项。 */
export function mergeKeywords(base: Keyword[], extra: Keyword[]): Keyword[] {
  const map = new Map<string, Keyword>();
  for (const k of base) {
    if (k.term?.trim()) map.set(k.term.toLowerCase(), k);
  }
  for (const k of extra) {
    if (k.term?.trim()) map.set(k.term.toLowerCase(), k);
  }
  return [...map.values()];
}

/**
 * 把一个 WXT 存储项包成 Observable：订阅时先发出当前值，之后每次变化（含跨设备同步推送）都会发出。
 * 这是整个项目的响应式原语，React 与内容脚本都基于它构建。
 */
export function item$<T>(item: StorageLike<T>): Observable<T> {
  return new Observable<T>((subscriber) => {
    let active = true;
    item.getValue().then(
      (v) => active && subscriber.next(v),
      (err) => subscriber.error(err),
    );
    const unwatch = item.watch((v) => subscriber.next(v));
    return () => {
      active = false;
      unwatch();
    };
  });
}

export interface EffectiveState {
  settings: Settings;
  keywords: Keyword[];
}

/** 页面实际生效的设置与词库；任一来源变化都会重新计算并发出。 */
export const effective$: Observable<EffectiveState> = combineLatest([
  item$(settingsItem),
  item$(userKeywordsItem),
]).pipe(
  map(([settings, keywords]) => ({ settings, keywords })),
  shareReplay({ bufferSize: 1, refCount: true }),
);
