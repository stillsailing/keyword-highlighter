import { browser } from '#imports';
import { settingsItem, userKeywordsItem } from '@/utils/storage';
import { useStorageItem } from '@/utils/use-storage-item';

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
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
  );
}

export function App() {
  const [settings, setSettings] = useStorageItem(settingsItem);
  const [userKeywords] = useStorageItem(userKeywordsItem);

  const total = userKeywords.length;

  return (
    <div className="bg-white p-4 text-slate-800">
      <header className="mb-4 flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">
          K
        </div>
        <div>
          <h1 className="text-sm font-semibold leading-tight">Keyword Highlighter</h1>
          <p className="text-xs text-slate-500">网页关键词高亮与释义</p>
        </div>
      </header>

      <div className="space-y-3">
        <label className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5">
          <div>
            <div className="text-sm font-medium">启用高亮</div>
            <div className="text-xs text-slate-500">在当前及新打开的页面生效</div>
          </div>
          <Toggle
            checked={settings.enabled}
            onChange={(v) => setSettings({ ...settings, enabled: v })}
          />
        </label>

        <label className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5">
          <div>
            <div className="text-sm font-medium">自动扫描</div>
            <div className="text-xs text-slate-500">加载后用 AI 高亮可见术语</div>
          </div>
          <Toggle
            checked={settings.autoScan}
            onChange={(v) => setSettings({ ...settings, autoScan: v })}
          />
        </label>
      </div>

      <div className="mt-4 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
        <span>词条数量</span>
        <span className="font-semibold text-slate-700">{total} 条</span>
      </div>

      <button
        onClick={() => browser.runtime.openOptionsPage()}
        className="mt-4 w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-700"
      >
        管理词库 / 导入配置
      </button>
    </div>
  );
}
