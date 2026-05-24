export interface Keyword {
  /** 匹配的关键词（大小写不敏感）。 */
  term: string;
  /** 主解释（多领域时为第一个领域的解释）。 */
  definition: string;
  /** 可选分类，便于在选项页中分组管理。 */
  category?: string;
  /** 可选的扩展阅读链接。 */
  link?: string;
  /** 加入词库的时间（epoch 毫秒）。 */
  addedAt?: number;
  /** 该词条适用的领域标签（AI 分析得出，可点击切换）。 */
  tags?: string[];
  /** 各领域对应的解释：领域名 -> 解释文本。 */
  explanations?: Record<string, string>;
}

export interface Settings {
  /** 是否在页面上启用高亮。 */
  enabled: boolean;
  /** 页面加载后自动用 AI 扫描可见区域、高亮其中值得解释的术语。 */
  autoScan: boolean;
}

/** 导入 / 导出配置文件的格式。 */
export interface KeywordConfigFile {
  version: 1;
  settings?: Partial<Settings>;
  keywords: Keyword[];
}

/** AI 接口配置（DeepSeek 等 OpenAI 兼容的 /chat/completions）。随账号同步。 */
export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}
