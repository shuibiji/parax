/**
 * @fileoverview 认一下 --model 参数传进来的模型名,归到哪个家族。
 *
 * 构建时用 --model 指定这批 SKILL.md 是给哪个模型用的,好挑对应的补丁文件
 * (model-overlays/{家族名}.md)。这个文件就管认名字这一件事。
 *
 * 有一条是有意为之:**不从宿主去猜模型**。宿主和模型是两回事——同一个
 * Claude Code 可以跑不同的模型,猜必错。想用哪个模型的补丁,就明确传 --model。
 *
 * 消费方:scripts/gen-skill-docs.ts 和 preamble/gen-model-overlay.ts。
 * 这个文件保持中立,不 import hosts/ 也不 import resolvers/,免得转出循环依赖。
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
