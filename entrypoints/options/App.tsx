import { useMemo, useRef, useState } from 'react';
import {
  aiConfigItem,
  mergeKeywords,
  settingsItem,
  translateLanguagesItem,
  userKeywordsItem,
} from '@/utils/storage';
import { downloadTextFile, exportConfig, parseConfig } from '@/utils/config-file';
import { formatAddedAt } from '@/utils/format';
import { useStorageItem } from '@/utils/use-storage-item';
import type { Keyword } from '@/utils/types';

interface Toast {
  kind: 'ok' | 'error';
  text: string;
}

const emptyDraft: Keyword = { term: '', definition: '', category: '', link: '' };

export function App() {
  const [settings, setSettings] = useStorageItem(settingsItem);
  const [userKeywords, setUserKeywords] = useStorageItem(userKeywordsItem);
  const [aiConfig, setAiConfig] = useStorageItem(aiConfigItem);
  const [languages, setLanguages] = useStorageItem(translateLanguagesItem);

  const [draft, setDraft] = useState<Keyword>(emptyDraft);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState<Toast | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const flash = (t: Toast) => {
    setToast(t);
    window.setTimeout(() => setToast(null), 2800);
  };

  const filteredUser = useMemo(() => {
    const q = query.trim().toLowerCase();
    const indexed = userKeywords.map((k, i) => ({ k, i }));
    if (!q) return indexed;
    return indexed.filter(
      ({ k }) =>
        k.term.toLowerCase().includes(q) ||
        k.definition.toLowerCase().includes(q) ||
        (k.category ?? '').toLowerCase().includes(q),
    );
  }, [userKeywords, query]);

  const resetDraft = () => {
    setDraft(emptyDraft);
    setEditingIndex(null);
  };

  const saveDraft = () => {
    const term = draft.term.trim();
    const definition = draft.definition.trim();
    if (!term || !definition) {
      flash({ kind: 'error', text: '关键词与解释均不能为空' });
      return;
    }
    const entry: Keyword = { term, definition };
    if (draft.category?.trim()) entry.category = draft.category.trim();
    if (draft.link?.trim()) entry.link = draft.link.trim();

    const next = [...userKeywords];
    const dupIndex = next.findIndex(
      (k, i) => i !== editingIndex && k.term.toLowerCase() === term.toLowerCase(),
    );
    if (dupIndex !== -1) {
      flash({ kind: 'error', text: `已存在同名词条「${term}」` });
      return;
    }
    if (editingIndex !== null) {
      // 编辑：保留原有的加入时间、领域 tags 与各领域解释（同步更新首个领域的解释）。
      const prev = next[editingIndex];
      entry.addedAt = prev.addedAt;
      if (prev.tags?.length) {
        entry.tags = prev.tags;
        entry.explanations = { ...prev.explanations, [prev.tags[0]]: definition };
      }
      next[editingIndex] = entry;
    } else {
      entry.addedAt = Date.now();
      next.unshift(entry);
    }
    setUserKeywords(next);
    resetDraft();
    flash({ kind: 'ok', text: editingIndex !== null ? '已更新' : '已添加' });
  };

  const editKeyword = (index: number) => {
    setEditingIndex(index);
    setDraft({ ...emptyDraft, ...userKeywords[index] });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const deleteKeyword = (index: number) => {
    setUserKeywords(userKeywords.filter((_, i) => i !== index));
    if (editingIndex === index) resetDraft();
  };

  const handleImport = async (file: File) => {
    try {
      const { keywords, settings: importedSettings } = parseConfig(await file.text());
      setUserKeywords(mergeKeywords(userKeywords, keywords));
      if (importedSettings) setSettings({ ...settings, ...importedSettings });
      flash({ kind: 'ok', text: `已导入 ${keywords.length} 条（同名自动合并）` });
    } catch (e) {
      flash({ kind: 'error', text: `导入失败：${(e as Error).message}` });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExport = () => {
    downloadTextFile('keyword-highlighter-config.json', exportConfig(userKeywords, settings));
    flash({ kind: 'ok', text: '已导出配置文件' });
  };

  return (
    <div className="mx-auto max-w-3xl px-5 py-8 text-slate-800">
      <header className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white">
          K
        </div>
        <div>
          <h1 className="text-xl font-bold">Keyword Highlighter 设置</h1>
          <p className="text-sm text-slate-500">
            配置随浏览器账号自动同步（browser.storage.sync）
          </p>
        </div>
      </header>

      {/* 开关 */}
      <section className="mb-6">
        <SettingRow
          title="启用高亮"
          desc="在网页中下划线标注关键词"
          checked={settings.enabled}
          onChange={(v) => setSettings({ ...settings, enabled: v })}
        />
      </section>

      {/* 新增 / 编辑 */}
      <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-semibold text-slate-700">
          {editingIndex !== null ? '编辑词条' : '添加自定义词条'}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="关键词 *"
            value={draft.term}
            placeholder="如：Webhook"
            onChange={(v) => setDraft({ ...draft, term: v })}
          />
          <Input
            label="分类"
            value={draft.category ?? ''}
            placeholder="如：后端"
            onChange={(v) => setDraft({ ...draft, category: v })}
          />
        </div>
        <div className="mt-3">
          <label className="mb-1 block text-xs font-medium text-slate-500">解释 *</label>
          <textarea
            value={draft.definition}
            onChange={(e) => setDraft({ ...draft, definition: e.target.value })}
            rows={3}
            placeholder="对该关键词的解释说明"
            className="w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
        </div>
        <div className="mt-3">
          <Input
            label="链接（可选）"
            value={draft.link ?? ''}
            placeholder="https://..."
            onChange={(v) => setDraft({ ...draft, link: v })}
          />
        </div>
        <div className="mt-4 flex gap-2">
          <button
            onClick={saveDraft}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700"
          >
            {editingIndex !== null ? '保存修改' : '添加'}
          </button>
          {editingIndex !== null && (
            <button
              onClick={resetDraft}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
            >
              取消
            </button>
          )}
        </div>
      </section>

      {/* 导入 / 导出 */}
      <section className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mr-auto">
          <h2 className="text-sm font-semibold text-slate-700">配置文件</h2>
          <p className="text-xs text-slate-500">导入/导出 JSON，便于备份与团队共享</p>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleImport(file);
          }}
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
        >
          导入配置
        </button>
        <button
          onClick={handleExport}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
        >
          导出配置
        </button>
      </section>

      {/* AI 解释配置 */}
      <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">AI 解释（DeepSeek）</h2>
        <p className="mb-3 text-xs text-slate-500">
          在网页中划词后右键「用 AI 解释」即可调用接口，结果会自动加入词库。默认接入 DeepSeek（OpenAI 兼容的
          <code className="mx-1 rounded bg-slate-100 px-1">/chat/completions</code>
          ），也可改成任意兼容服务。配置含 API Key 随账号同步、跨设备迁移。
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="接口地址 (Base URL)"
            value={aiConfig.baseUrl}
            placeholder="https://api.deepseek.com"
            onChange={(v) => setAiConfig({ ...aiConfig, baseUrl: v })}
          />
          <Input
            label="模型"
            value={aiConfig.model}
            placeholder="deepseek-chat"
            onChange={(v) => setAiConfig({ ...aiConfig, model: v })}
          />
        </div>
        <div className="mt-3">
          <Input
            label="API Key"
            type="password"
            value={aiConfig.apiKey}
            placeholder="sk-..."
            onChange={(v) => setAiConfig({ ...aiConfig, apiKey: v })}
          />
        </div>
      </section>

      {/* 翻译目标语言 */}
      <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700">AI 翻译</h2>
        <p className="mb-3 text-xs text-slate-500">
          划词后右键「用 AI 翻译」：中文默认译为英文、英文译为中文、中英混合译为中文；浮窗内可切换下列语言重新翻译。
        </p>
        <Input
          label="目标语言（逗号分隔，作为浮窗中的可选项）"
          value={languages.join('，')}
          placeholder="中文，English，日本語"
          onChange={(v) =>
            setLanguages(
              v
                .split(/[，,]/)
                .map((s) => s.trim())
                .filter(Boolean),
            )
          }
        />
      </section>

      {/* 用户词条列表 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-700">
            自定义词条（{userKeywords.length}）
          </h2>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索…"
            className="w-40 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        {userKeywords.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">
            还没有自定义词条。在上方添加，或导入一个配置文件。
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filteredUser.map(({ k, i }) => (
              <li key={`${k.term}-${i}`} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-slate-900">{k.term}</span>
                    {k.category && (
                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-medium text-indigo-600">
                        {k.category}
                      </span>
                    )}
                    {k.tags?.map((t) => (
                      <span key={t} className="rounded-full bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">
                        {t}
                      </span>
                    ))}
                    {k.addedAt && (
                      <span className="ml-auto shrink-0 text-xs text-slate-400">
                        加入于 {formatAddedAt(k.addedAt)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-slate-600">{k.definition}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    onClick={() => editKeyword(i)}
                    className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
                  >
                    编辑
                  </button>
                  <button
                    onClick={() => deleteKeyword(i)}
                    className="rounded px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-50"
                  >
                    删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-6 text-center text-xs text-slate-400">
        词条随浏览器账号同步；同名词条会相互覆盖。
      </p>

      {toast && (
        <div
          className={`fixed bottom-6 left-1/2 -translate-x-1/2 rounded-lg px-4 py-2 text-sm font-medium text-white shadow-lg ${
            toast.kind === 'ok' ? 'bg-slate-800' : 'bg-red-600'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

function SettingRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <div>
        <div className="text-sm font-medium text-slate-800">{title}</div>
        <div className="text-xs text-slate-500">{desc}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${
          checked ? 'bg-indigo-600' : 'bg-slate-300'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
            checked ? 'translate-x-5' : ''
          }`}
        />
      </button>
    </label>
  );
}

function Input({
  label,
  value,
  placeholder,
  type = 'text',
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  type?: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-500">{label}</label>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
      />
    </div>
  );
}
