import type { AiConfig } from './types';

interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

/** 调用 DeepSeek 等 OpenAI 兼容的 chat/completions 接口（在 background 中调用，绕过 CORS）。 */
async function chat(cfg: AiConfig, messages: ChatMessage[], temperature = 0.3): Promise<string> {
  if (!cfg.apiKey) throw new Error('未配置 AI API Key，请先到选项页填写');
  if (!cfg.baseUrl) throw new Error('未配置 AI 接口地址');

  const url = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({ model: cfg.model, temperature, messages }),
    });
  } catch {
    throw new Error('网络请求失败，请检查接口地址');
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`接口返回 ${res.status}${detail ? `：${detail.slice(0, 120)}` : ''}`);
  }

  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('接口未返回有效内容');
  return text;
}

/** 分析术语在哪些领域有不同含义，返回领域名数组（1-5 个）。 */
export async function analyzeDomains(term: string, cfg: AiConfig): Promise<string[]> {
  const text = await chat(cfg, [
    {
      role: 'system',
      content:
        '判断给定术语在不同专业领域中是否有不同含义，列出需要分别解释的领域。' +
        '返回一个 JSON 字符串数组，每个元素是简短领域名（2-8 个汉字），按常见度排序，最多 5 个；' +
        '若只有一种常见含义则返回单元素数组。只输出 JSON 数组本身，不要其它文字。',
    },
    { role: 'user', content: term },
  ]);
  return parseDomains(text);
}

function parseDomains(text: string): string[] {
  const match = text.match(/\[[\s\S]*\]/);
  if (match) {
    try {
      const arr = JSON.parse(match[0]);
      if (Array.isArray(arr)) {
        const cleaned = [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))].slice(0, 5);
        if (cleaned.length) return cleaned;
      }
    } catch {
      /* 解析失败时退化为通用领域 */
    }
  }
  return ['通用'];
}

/** 把文本翻译成目标语言（targetLang 为语言显示名，如「中文」「English」）。 */
export async function translateText(text: string, targetLang: string, cfg: AiConfig): Promise<string> {
  return chat(cfg, [
    {
      role: 'system',
      content:
        `你是翻译助手。请把用户提供的文本翻译成「${targetLang}」，只输出译文本身，` +
        '不要解释、不要附加说明、不要复述原文；保留代码、专有名词与基本格式。',
    },
    { role: 'user', content: text },
  ]);
}

/** 解释一个术语；给定 domain 时在该领域语境下解释。 */
export async function explainTerm(term: string, cfg: AiConfig, domain?: string): Promise<string> {
  const system = domain
    ? `你是术语解释助手。请在「${domain}」领域的语境中解释用户给出的术语，2-3 句简洁中文；若是缩写，给出该领域中的英文全称。只输出解释本身，不要寒暄或复述术语名。`
    : '你是术语解释助手。用简洁的中文解释用户给出的术语，2-3 句话；若是缩写，给出英文全称。只输出解释本身，不要寒暄或复述术语名。';
  return chat(cfg, [
    { role: 'system', content: system },
    { role: 'user', content: term },
  ]);
}
