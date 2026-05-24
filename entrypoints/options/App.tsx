import { useMemo, useRef, useState } from 'react';
import { aiConfigItem, mergeKeywords, settingsItem, userKeywordsItem } from '@/utils/storage';
import { downloadTextFile, exportConfig, parseConfig } from '@/utils/config-file';
import { formatAddedAt } from '@/utils/format';
import { useStorageItem } from '@/utils/use-storage-item';
import type { Keyword } from '@/utils/types';

interface Toast {
  kind: 'ok' | 'error';
  text: string;
}

const emptyDraft: Keyword = { term: '', definition: '', category: '', link: '' };
const PAGE_SIZE = 10;

export function App() {
  const [settings, setSettings] = useStorageItem(settingsItem);
  const [userKeywords, setUserKeywords] = useStorageItem(userKeywordsItem);
  const [aiConfig, setAiConfig] = useStorageItem(aiConfigItem);

  const [draft, setDraft] = useState<Keyword>(emptyDraft);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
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
        (k.category ?? '').toLowerCase().includes(q) ||
        (k.tags ?? []).some((t) => t.toLowerCase().includes(q)),
    );
  }, [userKeywords, query]);

  const totalPages = Math.max(1, Math.ceil(filteredUser.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filteredUser.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const search = (v: string) => {
    setQuery(v);
    setPage(1);
  };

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
    <div className="mx-auto max-w-5xl px-6 py-8 text-slate-800">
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
      <section className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SettingRow
          title="启用高亮"
          desc="在网页中下划线标注关键词"
          checked={settings.enabled}
          onChange={(v) => setSettings({ ...settings, enabled: v })}
        />
        <SettingRow
          title="自动扫描页面"
          desc="加载后用 AI 高亮可见区域中值得解释的术语（消耗接口调用）"
          checked={settings.autoScan}
          onChange={(v) => setSettings({ ...settings, autoScan: v })}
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

      {/* 用户词条表格 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-700">
            自定义词条（{userKeywords.length}）
          </h2>
          <input
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="搜索关键词 / 解释 / 分类 / 标签…"
            className="w-64 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        {userKeywords.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-400">
            还没有自定义词条。在上方添加，或导入一个配置文件。
          </p>
        ) : filteredUser.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-400">没有匹配「{query}」的词条。</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2 pr-3 font-medium">关键词</th>
                    <th className="py-2 pr-3 font-medium">分类 / 领域</th>
                    <th className="py-2 pr-3 font-medium">解释</th>
                    <th className="w-20 py-2 pr-3 font-medium">加入时间</th>
                    <th className="py-2 text-right font-medium whitespace-nowrap">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map(({ k, i }) => (
                    <tr key={`${k.term}-${i}`} className="border-b border-slate-100 align-top">
                      <td className="py-2.5 pr-3 font-medium text-slate-900">{k.term}</td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap gap-1">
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
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">
                        <p className="line-clamp-2">{k.definition}</p>
                      </td>
                      <td className="w-20 py-2.5 pr-3 text-xs leading-snug text-slate-400">
                        {formatAddedAt(k.addedAt)}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="text-xs text-slate-500">
                  共 {filteredUser.length} 条 · 第 {currentPage}/{totalPages} 页
                </span>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => setPage(currentPage - 1)}
                    disabled={currentPage <= 1}
                    className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
                  >
                    上一页
                  </button>
                  <button
                    onClick={() => setPage(currentPage + 1)}
                    disabled={currentPage >= totalPages}
                    className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
                  >
                    下一页
                  </button>
                </div>
              </div>
            )}
          </>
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
