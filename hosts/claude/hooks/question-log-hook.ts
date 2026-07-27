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
      id: match[1]!,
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

function extractRecommended(questionText: string, opts: string[]): string | undefined {
  const labelMatches = opts.filter((o) => RECOMMENDED_LABEL_RE.test(o));
  if (labelMatches.length === 1) return labelMatches[0]!.replace(RECOMMENDED_LABEL_RE, '').trim();
  if (labelMatches.length > 1) return undefined;
  const m = questionText.match(/Recommendation:\s*([^\n]+)/i);
  if (!m) return undefined;
  const recPhrase = m[1]!.trim();
  const matchByPrefix = opts.find((o) => o.toLowerCase().startsWith(recPhrase.toLowerCase().slice(0, 12)));
  return matchByPrefix;
}

function extractUserChoices(response: unknown, questionCount: number): Array<{ choice: string; free_text?: string }> {
  const out: Array<{ choice: string; free_text?: string }> = [];
  if (!response) { for (let i = 0; i < questionCount; i++) out.push({ choice: '__unknown__' }); return out; }
  const rec = response as Record<string, unknown>;
  if (Array.isArray(rec.answers)) {
    for (const a of rec.answers as Array<Record<string, unknown>>) {
      out.push({ choice: (a.option_label || a.label || a.choice || a.answer || '__unknown__') as string, free_text: (a.free_text || a.other_text) as string | undefined });
    }
    while (out.length < questionCount) out.push({ choice: '__unknown__' });
    return out;
  }
  if (Array.isArray(rec.questions)) {
    for (const q of rec.questions as Array<Record<string, unknown>>) {
      out.push({ choice: (q.user_answer || q.answer || q.choice || '__unknown__') as string });
    }
    while (out.length < questionCount) out.push({ choice: '__unknown__' });
    return out;
  }
  for (let i = 0; i < questionCount; i++) out.push({ choice: `__response-shape-unknown:${JSON.stringify(response).slice(0, 80)}__` });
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

  const choices = extractUserChoices(stdin.tool_response, questions.length);

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i]!;
    const qText = q.question || '';
    if (!qText) continue;
    const opts = optionLabels(q.options || []);
    const { id, stripped_question } = extractQuestionId('unknown', qText, opts);
    const recommended = extractRecommended(stripped_question, opts);
    const summary = stripped_question.slice(0, 200);
    const choice = choices[i] || { choice: '__unknown__' };
    // 每题的 tool_use_id 加 -q 序号:日志 CLI 按 source+tool_use_id 去重,一次调用带多题时
    // 不加后缀会只落第一条、其余全被当重复丢掉(对齐 question-preference-hook 的代答路径)。
    // 先把 base 切到 120,给后缀留位——若 append 后再切 128,超长 id 会把 -qN 削掉、又撞回去。
    const perQuestionToolUseId = stdin.tool_use_id ? `${stdin.tool_use_id.slice(0, 120)}-q${i + 1}` : undefined;

    const payload: Record<string, unknown> = {
      skill: 'unknown', question_id: id, question_summary: summary,
      options_count: opts.length, user_choice: String(choice.choice).slice(0, 64),
      source: choice.free_text ? 'auq-other' : 'hook',
      session_id: stdin.session_id?.slice(0, 64), tool_use_id: perQuestionToolUseId,
    };
    if (recommended) payload.recommended = recommended.slice(0, 64);
    if (choice.free_text) payload.free_text = String(choice.free_text);
    spawnLog(payload, stdin.cwd);
  }
  process.exit(0);
}

if (import.meta.main) { main().catch((e) => { logHookError(`main crash: ${(e as Error).message}`); process.exit(0); }); }
