/**
 * @fileoverview 开场白的一段:给不同模型的脾气打个补丁。
 *
 * 同一个 skill,不同模型跑出来的味道不一样——有的爱啰嗦,有的爱自作主张。
 * 与其把这些迁就写进 skill 正文(那样每个 skill 都得写一遍),不如按模型单独存一份
 * 补丁文件,构建时按 --model 参数挑一份贴进开场白。
 *
 * 补丁文件放在 model-overlays/{模型名}.md。首行可以写 {{INHERIT:另一个模型}}
 * 来继承——比如某个具体版本继承它所属的大家族,只写自己多出来的那几条,
 * 不用把家族共有的再抄一遍。继承可以套多层,同一个文件不会被套两次。
 *
 * 补丁只是"偏好",不是"规则":正文明确写了 skill 规则优先。补丁跟 skill
 * 打架时,听 skill 的。
 *
 * 找不到对应的补丁文件、或者构建时压根没传模型 → 返回空字符串,这段就不出现。
 * 没有补丁不是错误,只是没有而已。
 *
 * 消费方:所有 skill 都带。但位置有讲究——带交互协议的那些 skill 会把它挪到
 * 提问格式那段之后再注入,免得模型把补丁当成了提问节奏的默认规矩。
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
