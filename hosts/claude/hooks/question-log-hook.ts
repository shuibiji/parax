#!/usr/bin/env bun
/**
 * AskUserQuestion 的提问后记录钩子(PostToolUse)。
 * 把每次弹窗的问题和用户选择,经 parax-question-log 落进项目提问日志。
 * 问题编号:文本里带 <parax-qid:编号> 标记就用标记(注册过的问题),
 * 没带就退回内容 hash 的临时编号(只用于观察统计,不作执行依据)。
 * 任何异常都不拦会话(exit 0),错误记到 ~/.parax/hook-errors.log。
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawnSync } from 'child_process';
import { getConfigValue } from '../../../bin/parax-config.ts';
import { resolveOptionKey } from '../../../lib/option-key.ts';
import { loadQuestionLookup } from '../../../lib/registry-load.ts';

interface HookStdin {
  session_id?: string; hook_event_name?: string; tool_name?: string; tool_use_id?: string;
  tool_input?: { questions?: Array<{ question?: string; options?: Array<string | { label?: string; description?: string }>; multiSelect?: boolean }>; };
  tool_response?: unknown; cwd?: string;
}

const RECOMMENDED_LABEL_RE = /\(recommended\)\s*$/i;

/** 问题编号标记:skill 在问题文本里埋的 <parax-qid:编号>,与偏好钩子共用同一格式。 */
const MARKER_RE = /<parax-qid:([a-z0-9-]{1,64})>/i;

function logHookError(msg: string): void {
  try {
    const sr = process.env.PARAX_STATE_ROOT || path.join(os.homedir(), '.parax');
    fs.mkdirSync(sr, { recursive: true });
    fs.appendFileSync(path.join(sr, 'hook-errors.log'), `${new Date().toISOString()} question-log-hook: ${msg}\n`);
  } catch {}
}

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let buf = ''; process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (c) => (buf += c)); process.stdin.on('end', () => resolve(buf));
    process.stdin.on('error', () => resolve(buf)); setTimeout(() => resolve(buf), 2000);
  });
}

function hashQuestionId(skill: string, question: string, options: string[]): string {
  return `hook-${crypto.createHash('sha1').update(`${skill}::${question}::${[...options].sort().join('|')}`).digest('hex').slice(0, 10)}`;
}

/**
 * 取问题编号:标记优先,没标记退回 hash。
 * 同时返回剥掉标记的问题文本——摘要和推荐项解析都用剥净的文本,标记不进日志。
 */
function extractQuestionId(
  skill: string,
  questionText: string,
  options: string[],
): { id: string; marker_present: boolean; stripped_question: string } {
  const match = questionText.match(MARKER_RE);
  if (match) {
    return {
      // 标记正则带 /i,大写编号也能匹配;而花名册的键和日志 CLI 都只认小写 kebab。
      // 原样透传会让整条记录被 CLI 拒收,用户的选择就此丢失。编号空间本就是小写,
      // 归一化过去指向的是同一个问题。
      id: match[1]!.toLowerCase(),
      marker_present: true,
      stripped_question: questionText.replace(MARKER_RE, '').trim(),
    };
  }
  return {
    id: hashQuestionId(skill, questionText, options),
    marker_present: false,
    stripped_question: questionText,
  };
}

function optionLabels(opts: Array<string | { label?: string; description?: string }>): string[] {
  return opts.map((o) => (typeof o === 'string' ? o : o.label || o.description || ''));
}

/**
 * 认推荐项:先看 (recommended) 标签,退而匹配 Recommendation 那一行。
 * 两条路都要求唯一——匹配到多个就是有歧义,不认。散文那行只取前 12 个字比,
 * "Recommendation: Re" 这种短前缀会同时命中 Revise 和 Reject,擅自取第一个
 * 会把"跟随推荐"记成真,而用户选的其实是另一项。提问前钩子对同样的输入判歧义
 * 并放行,两个钩子必须同一把尺。
 */
function extractRecommended(questionText: string, opts: string[]): string | undefined {
  const labelMatches = opts.filter((o) => RECOMMENDED_LABEL_RE.test(o));
  if (labelMatches.length === 1) {
    const bare = labelMatches[0]!.replace(RECOMMENDED_LABEL_RE, '').trim();
    // 剥掉尾巴后可能与另一个选项的文字撞上。此时推荐项已无法与那一项区分,
    // 硬记下来会把"用户选了同名的另一项"判成跟随了推荐。
    const collides = opts.some((o) => o !== labelMatches[0] && o.trim() === bare);
    return collides ? undefined : bare;
  }
  if (labelMatches.length > 1) return undefined;
  const m = questionText.match(/Recommendation:\s*([^\n]+)/i);
  if (!m) return undefined;
  const recPhrase = m[1]!.trim().toLowerCase().slice(0, 12);
  const prefixMatches = opts.filter((o) => o.toLowerCase().startsWith(recPhrase));
  return prefixMatches.length === 1 ? prefixMatches[0] : undefined;
}

function extractUserChoices(
  response: unknown,
  questions: Array<{ question?: string }>,
): Array<{ choice: string; free_text?: string }> {
  const out: Array<{ choice: string; free_text?: string }> = [];
  if (!response) { for (let i = 0; i < questions.length; i++) out.push({ choice: '__unknown__' }); return out; }
  const rec = response as Record<string, unknown>;
  if (Array.isArray(rec.answers)) {
    for (const a of rec.answers as Array<Record<string, unknown>>) {
      out.push({ choice: (a.option_label || a.label || a.choice || a.answer || '__unknown__') as string, free_text: (a.free_text || a.other_text) as string | undefined });
    }
    while (out.length < questions.length) out.push({ choice: '__unknown__' });
    return out;
  }
  // Claude Code 2.1.220 真实 PostToolUse 形状:
  // {questions:[...], answers:{"问题原文":"选项文字"}, annotations:{...}}
  // gstack/parax 旧测试夹具一直假定 answers 是数组,所以真实点击被记成 __unknown__。
  if (rec.answers && typeof rec.answers === 'object' && !Array.isArray(rec.answers)) {
    const answers = rec.answers as Record<string, unknown>;
    // 自由文本走 annotations,与 answers 同样按问题原文取,值里带一个 notes 字段。
    // 只读 answers 会让 auq-other 这个来源在真实链路上永远产生不了。
    const annotations = (rec.annotations && typeof rec.annotations === 'object' && !Array.isArray(rec.annotations)
      ? rec.annotations
      : {}) as Record<string, unknown>;
    for (const q of questions) {
      const key = q.question;
      const answer = key ? answers[key] : undefined;
      const note = key ? (annotations[key] as { notes?: unknown } | undefined)?.notes : undefined;
      const choice = typeof answer === 'string' && answer.length > 0 ? answer : '__unknown__';
      out.push(typeof note === 'string' && note.length > 0 ? { choice, free_text: note } : { choice });
    }
    return out;
  }
  if (Array.isArray(rec.questions)) {
    for (const q of rec.questions as Array<Record<string, unknown>>) {
      out.push({ choice: (q.user_answer || q.answer || q.choice || '__unknown__') as string });
    }
    while (out.length < questions.length) out.push({ choice: '__unknown__' });
    return out;
  }
  for (let i = 0; i < questions.length; i++) out.push({ choice: `__response-shape-unknown:${JSON.stringify(response).slice(0, 80)}__` });
  return out;
}

function spawnLog(payload: Record<string, unknown>, cwd?: string): void {
  const here = path.dirname(new URL(import.meta.url).pathname);
  const repoRoot = path.resolve(here, '..', '..', '..');
  const bin = path.join(repoRoot, 'bin', 'parax-question-log.ts');
  const res = spawnSync('bun', [bin, JSON.stringify(payload)], {
    encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 3000,
    cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
  });
  if (res.status !== 0) logHookError(`parax-question-log exited ${res.status}: ${res.stderr || res.stdout}`);
}

async function main(): Promise<void> {
  const raw = await readStdin();
  if (!raw.trim()) { process.exit(0); }
  let stdin: HookStdin;
  try { stdin = JSON.parse(raw); } catch (e) { logHookError(`stdin parse: ${(e as Error).message}`); process.exit(0); }

  // question_tuning 总开关:关(默认)则不记日志
  if (getConfigValue('question_tuning') !== 'true') { process.exit(0); }

  const toolName = stdin.tool_name || '';
  if (toolName !== 'AskUserQuestion' && !toolName.match(/^mcp__.+__AskUserQuestion$/)) { process.exit(0); }

  const questions = stdin.tool_input?.questions || [];
  if (questions.length === 0) { process.exit(0); }

  const choices = extractUserChoices(stdin.tool_response, questions);
  // 花名册读不到时每个编号都查不到键,落盘保留界面原文——记得下来,只是不能按键统计。
  const lookup = await loadQuestionLookup(logHookError);

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i]!;
    const qText = q.question || '';
    if (!qText) continue;
    const opts = optionLabels(q.options || []);
    const { id, stripped_question } = extractQuestionId('unknown', qText, opts);
    const recommended = extractRecommended(stripped_question, opts);
    // 问题文本只有一个标记时,剥完就空了。日志 CLI 要求摘要非空,原样送过去
    // 整条会被拒——这次提问就此没有记录。退回用编号,它至少能指认是哪道题。
    const summary = (stripped_question || id).slice(0, 200);
    const choice = choices[i] || { choice: '__unknown__' };
    // 每题的 tool_use_id 加 -q 序号:日志 CLI 按 source+tool_use_id 去重,一次调用带多题时
    // 不加后缀会只落第一条、其余全被当重复丢掉(对齐 question-preference-hook 的代答路径)。
    // 先把 base 切到 120,给后缀留位——若 append 后再切 128,超长 id 会把 -qN 削掉、又撞回去。
    const perQuestionToolUseId = stdin.tool_use_id ? `${stdin.tool_use_id.slice(0, 120)}-q${i + 1}` : undefined;

    // 答案与推荐项都换成花名册的键。两边必须同一把尺:只换一边,
    // followed_recommendation 会拿键跟标签比,恒判不相等。
    const registryKeys = lookup(id)?.options;
    const rawChoice = String(choice.choice);
    const choiceKey = resolveOptionKey(registryKeys, rawChoice, opts) ?? rawChoice;
    const recommendedKey = recommended
      ? (resolveOptionKey(registryKeys, recommended, opts) ?? recommended)
      : undefined;

    const payload: Record<string, unknown> = {
      skill: 'unknown', question_id: id, question_summary: summary,
      options_count: opts.length, user_choice: choiceKey.slice(0, 64),
      source: choice.free_text ? 'auq-other' : 'hook',
      session_id: stdin.session_id?.slice(0, 64), tool_use_id: perQuestionToolUseId,
    };
    if (recommendedKey) payload.recommended = recommendedKey.slice(0, 64);
    if (choice.free_text) payload.free_text = String(choice.free_text);
    spawnLog(payload, stdin.cwd);
  }
  process.exit(0);
}

if (import.meta.main) { main().catch((e) => { logHookError(`main crash: ${(e as Error).message}`); process.exit(0); }); }
