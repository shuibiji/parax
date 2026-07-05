/**
 * @fileoverview 模型分类——中性模块,不导入 hosts/ 或 generators/。
 * 模型补丁文件在 model-overlays/{family}.md,构建时由 --model 参数选择。
 * 不对 host 自动推断模型(host ≠ model):Claude Code 可跑多种模型。
 */
export const ALL_MODEL_NAMES = [
  'claude',
  'opus-4-7',
  'gpt',
  'gpt-5.4',
  'gemini',
  'o-series',
] as const;

export type Model = (typeof ALL_MODEL_NAMES)[number];

/** CLI 输入的模型名归一化到已知 family。未知 → null。 */
export function resolveModel(input: string): Model | null {
  const s = input.trim();
  if (!s) { return null; }
  if ((ALL_MODEL_NAMES as readonly string[]).includes(s)) { return s as Model; }
  if (/^gpt-5\.4(-|$)/.test(s)) { return 'gpt-5.4'; }
  if (/^gpt(-|$)/.test(s)) { return 'gpt'; }
  if (/^o[0-9]+(-|$)/.test(s)) { return 'o-series'; }
  if (/^claude-opus-4-7(-|$)/.test(s)) { return 'opus-4-7'; }
  if (/^claude(-|$)/.test(s)) { return 'claude'; }
  if (/^gemini(-|$)/.test(s)) { return 'gemini'; }
  return null;
}
