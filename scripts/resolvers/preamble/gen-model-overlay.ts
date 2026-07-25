/**
 * @fileoverview 按模型往开场白里贴一段"这个模型要注意什么"。
 *
 * 同一本 SKILL.md 会喂给不同模型,而不同模型要提醒的事不一样。写进 skill 正文
 * 的话每个 skill 都得写一遍,换个模型还全不对。所以按模型各存一份补丁文件
 * (model-overlays/{模型名}.md),构建时用 --model 挑一份贴进来。补丁文件首行
 * 可以写 {{INHERIT:另一个模型}} 继承,只写自己多出来的几条;能套多层,同一个
 * 文件不会被套两次。补丁只是偏好不是规则——贴出来的正文写明了跟 skill 打架时
 * 听 skill 的。
 *
 * 构建时不传 --model 默认就是 claude,所以正常构建出来的产物**永远带着这段**。
 * 只有传进来的模型没有对应补丁文件时才返回空、这段不出现,那不算错,只是这个
 * 模型还没写补丁。(今天 model-overlays/ 下就 claude.md 一个文件。)
 *
 * 消费方(带开场白的 12 个 skill,全都有):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 * - learn
 * - parax-upgrade
 * 上面前 10 个带交互协议,会把这段挪到提问格式那段之后再贴,免得模型把补丁
 * 当成提问节奏的默认规矩;learn、parax-upgrade 就贴在原位。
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
