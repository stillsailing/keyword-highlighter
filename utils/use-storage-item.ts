import { useEffect, useState } from 'react';
import { item$, type StorageLike } from './storage';

/**
 * 订阅一个 WXT 存储项并提供乐观更新。
 * 读取走 RxJS 的 `item$`（与内容脚本同一套响应式原语）；其它设备/页面的改动会自动反映过来。
 */
export function useStorageItem<T>(item: StorageLike<T>) {
  const [value, setValue] = useState<T>(item.fallback);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const sub = item$(item).subscribe((v) => {
      setValue(v);
      setLoaded(true);
    });
    return () => sub.unsubscribe();
  }, [item]);

  const update = (v: T) => {
    setValue(v);
    void item.setValue(v);
  };

  return [value, update, loaded] as const;
}
