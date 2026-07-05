/**
 * @fileoverview preamble 段:模型补丁(TIER1 全员)。
 * 读取 model-overlays/{model}.md,注入为"模型专有行为偏好,skill 规则优先"段。
 * 支持 INHERIT 指令(例如 gpt-5.4.md 首行 {{INHERIT:gpt}} 继承 gpt.md)。
 * 文件不存在或 model 未传 → 返回空字符串(优雅降级)。
 * 对齐参照实现:generateModelOverlay(model-overlay.ts)。
 */
import * as fs from 'fs';
import * as path from 'path';

const OVERLAY_DIR = path.resolve(import.meta.dir, '../../../model-overlays');
const INHERIT_RE = /^\s*\{\{INHERIT:([a-z0-9-]+(?:\.[0-9]+)*)\}\}\s*\n/;

function readOverlay(model: string, seen: Set<string> = new Set()): string {
  if (seen.has(model)) { return ''; }
  seen.add(model);
  const filePath = path.join(OVERLAY_DIR, `${model}.md`);
  if (!fs.existsSync(filePath)) { return ''; }
  const raw = fs.readFileSync(filePath, 'utf-8');
  const match = raw.match(INHERIT_RE);
  if (!match) { return raw.trim(); }
  const baseModel = match[1]!;
  const base = readOverlay(baseModel, seen);
  const rest = raw.replace(INHERIT_RE, '').trim();
  if (!base) { return rest; }
  return `${base}\n\n${rest}`;
}

export function genModelOverlay(model?: string): string {
  if (!model) { return ''; }
  const content = readOverlay(model);
  if (!content) { return ''; }
  return `## Model-Specific Behavioral Patch (${model})

The following nudges are tuned for the ${model} model family. They are
**subordinate** to skill workflow, STOP points, AskUserQuestion gates, plan-mode
safety, and review gates. If a nudge below conflicts with skill instructions,
the skill wins. Treat these as preferences, not rules.

${content}`;
}
