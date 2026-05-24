/** 将时间戳格式化为「2026 年 5 月 24 日 12:59」（数字两侧留空格，符合中英混排排版）。 */
export function formatAddedAt(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
