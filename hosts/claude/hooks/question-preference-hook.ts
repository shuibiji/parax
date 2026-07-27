#!/usr/bin/env bun
/**
 * AskUserQuestion 的提问前拦截钩子(PreToolUse)。
 * 作用:把用户明确说过"别再问"的两难问题,自动按推荐项决定,省一次弹窗。
 *
 * 每个问题的判定顺序(任何一步不满足,整次调用放行、照常弹窗):
 *   1. 问题文本里必须带 <parax-qid:编号> 标记——没带标记的问题只观察、绝不代答;
 *      临时 hash 编号只用于记日志,永远不当执行依据。
 *   2. 该编号在本项目偏好里是 never-ask / ask-only-for-one-way。
 *   3. 编号必须在注册表里,且不是单向门。注册表是门型的唯一事实来源;
 *      未注册编号一律只观察。单向门=不可逆操作,永远弹窗,偏好不能豁免。
 *   4. 编号不是拆分链(-split-)的子问题——拆分链的选项集必须逐个问用户。
 *   5. 能无歧义地解析出唯一推荐项:(recommended) 标签优先,退而匹配 Recommendation 行;
 *      两个标签、或匹配不到选项 = 有歧义,放行照常弹窗。
 * 多个问题打包在一次调用里时,全部合格才代答,任何一个不合格整次放行。
 *
 * 代答走 deny:deny 会拦掉工具调用,提问后钩子(PostToolUse)因此不会触发,
 * 所以代答记录在这里直接补写进提问日志(source=auto-decided),否则统计会漏掉所有代答。
 *
 * 项目桶:与 CLI 同一套 slug 算法(git 远端地址优先,退回目录路径),
 * 保证 plan-tune 经 CLI 写下的偏好,这里读的是同一个文件。
 * 任何异常都放行(exit 0),错误记到 ~/.parax/hook-errors.log,绝不卡死用户会话。
 */
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawnSync } from 'child_process';
import { slugify } from '../../../bin/parax-slug.ts';
import { getConfigValue } from '../../../bin/parax-config.ts';

interface HookStdin {
  session_id?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_use_id?: string;
  tool_input?: {
    questions?: Array<{
      question?: string;
      options?: Array<string | { label?: string; description?: string }>;
      multiSelect?: boolean;
    }>;
  };
  cwd?: string;
}

interface RegistryEntry { id: string; door_type?: 'one-way' | 'two-way'; }

const RECOMMENDED_LABEL_RE = /\(recommended\)\s*$/i;

/** 问题编号标记:skill 在问题文本里埋的 <parax-qid:编号>,钩子据此认出这是注册过的哪个问题。 */
const MARKER_RE = /<parax-qid:([a-z0-9-]{1,64})>/i;

let registryCache: Record<string, RegistryEntry> | null = null;

function stateRoot(): string {
  return process.env.PARAX_STATE_ROOT || path.join(os.homedir(), '.parax');
}

function logHookError(msg: string): void {
  try {
    const sr = stateRoot();
    fs.mkdirSync(sr, { recursive: true });
    fs.appendFileSync(path.join(sr, 'hook-errors.log'),
      `${new Date().toISOString()} question-preference-hook: ${msg}\n`);
  } catch { /* swallow */ }
}

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let buf = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => (buf += chunk));
    process.stdin.on('end', () => resolve(buf));
    process.stdin.on('error', () => resolve(buf));
    setTimeout(() => resolve(buf), 2000);
  });
}

function defer(additionalContext?: string): void {
  const out: Record<string, unknown> = { hookEventName: 'PreToolUse', permissionDecision: 'defer' };
  if (additionalContext) out.additionalContext = additionalContext;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: out }));
  process.exit(0);
}

function deny(reason: string): void {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  }));
  process.exit(0);
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf-8')); } catch { return null; }
}

/**
 * 算本项目的偏好文件落在哪个桶。与 CLI 的取值链完全同源:git 远端地址,
 * 取不到就用工具调用发生时的目录路径,再经同一个 slugify 归一。
 */
function resolveSlug(cwd: string | undefined): string {
  try {
    const res = spawnSync('git', ['remote', 'get-url', 'origin'], {
      cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
      encoding: 'utf-8',
      timeout: 1500,
    });
    const remote = res.status === 0 ? (res.stdout || '').trim() : '';
    return slugify(remote || cwd || '');
  } catch {
    return cwd ? path.basename(cwd) : 'unknown';
  }
}

function lookupPreference(slug: string, questionId: string): { preference: string | undefined; source: 'project' | 'none' } {
  const sr = stateRoot();
  const projectFile = path.join(sr, 'projects', slug, 'question-preferences.json');
  const project = readJsonSafe(projectFile);
  if (project && typeof project[questionId] === 'string') {
    return { preference: project[questionId] as string, source: 'project' };
  }
  return { preference: undefined, source: 'none' };
}

function loadRegistry(): Record<string, RegistryEntry> {
  if (registryCache) return registryCache;
  registryCache = {};
  try {
    const here = path.dirname(new URL(import.meta.url).pathname);
    const repoRoot = path.resolve(here, '..', '..', '..');
    const regPath = path.join(repoRoot, 'scripts', 'question-registry.ts');
    if (!fs.existsSync(regPath)) return registryCache;
    const src = fs.readFileSync(regPath, 'utf-8');
    const blockRe = /'([a-z0-9-]+)':\s*\{[^}]*?door_type:\s*'(one-way|two-way)'[^}]*?\}/g;
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(src))) {
      registryCache[m[1]!] = { id: m[1]!, door_type: m[2] as 'one-way' | 'two-way' };
    }
  } catch (e) { logHookError(`registry load failed: ${(e as Error).message}`); }
  return registryCache;
}

function optionLabels(opts: Array<string | { label?: string; description?: string }>): string[] {
  return opts.map((o) => (typeof o === 'string' ? o : o.label || o.description || ''));
}

function extractRecommended(questionText: string, opts: string[]): { recommended: string | undefined; ambiguous: boolean } {
  const labelMatches = opts.filter((o) => RECOMMENDED_LABEL_RE.test(o));
  if (labelMatches.length === 1) return { recommended: labelMatches[0]!.replace(RECOMMENDED_LABEL_RE, '').trim(), ambiguous: false };
  if (labelMatches.length > 1) return { recommended: undefined, ambiguous: true };
  const m = questionText.match(/Recommendation:\s*([^\n]+)/i);
  if (!m) return { recommended: undefined, ambiguous: false };
  const recPhrase = m[1]!.trim();
  const prefixMatches = opts.filter((o) => o.toLowerCase().startsWith(recPhrase.toLowerCase().slice(0, 12)));
  if (prefixMatches.length === 1) return { recommended: prefixMatches[0]!, ambiguous: false };
  if (prefixMatches.length > 1) return { recommended: undefined, ambiguous: true };
  return { recommended: undefined, ambiguous: false };
}

/**
 * 把一条代答直接写进提问日志(source=auto-decided)。
 * 必须在这里写:deny 拦掉了工具调用,提问后钩子不会触发,这条记录没有别人会补。
 * 经 CLI 落盘,校验、去重、桶定位全部复用同一条路径。
 */
function logAutoDecided(
  questionId: string,
  questionSummary: string,
  recommended: string,
  optionsCount: number,
  sessionId: string | undefined,
  toolUseId: string | undefined,
  cwd: string | undefined,
): void {
  try {
    const here = path.dirname(new URL(import.meta.url).pathname);
    const repoRoot = path.resolve(here, '..', '..', '..');
    const bin = path.join(repoRoot, 'bin', 'parax-question-log.ts');
    const payload: Record<string, unknown> = {
      skill: 'unknown',
      question_id: questionId,
      question_summary: questionSummary.slice(0, 200),
      options_count: optionsCount,
      user_choice: recommended.slice(0, 64),
      recommended: recommended.slice(0, 64),
      source: 'auto-decided',
      session_id: sessionId?.slice(0, 64),
      tool_use_id: toolUseId?.slice(0, 128),
    };
    spawnSync('bun', [bin, JSON.stringify(payload)], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000,
      // 用工具调用发生时的目录跑 CLI,CLI 的 slug 才会解析到用户所在的项目桶
      cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
    });
  } catch (e) {
    logHookError(`logAutoDecided failed: ${(e as Error).message}`);
  }
}

async function main(): Promise<void> {
  const raw = await readStdin();
  if (!raw.trim()) { defer(); return; }
  let stdin: HookStdin;
  try { stdin = JSON.parse(raw); } catch (e) { logHookError(`stdin parse failed: ${(e as Error).message}`); defer(); return; }

  // question_tuning 总开关:关(默认)则不代答,照常弹窗
  if (getConfigValue('question_tuning') !== 'true') { defer(); return; }

  const toolName = stdin.tool_name || '';
  if (toolName !== 'AskUserQuestion' && !toolName.match(/^mcp__.+__AskUserQuestion$/)) { defer(); return; }

  const questions = stdin.tool_input?.questions || [];
  if (questions.length === 0) { defer(); return; }

  const registry = loadRegistry();
  const slug = resolveSlug(stdin.cwd);

  // 逐题过五道闸,全部通过才允许代答;收集每题的(编号, 推荐项, 偏好值)供落日志和拼决定用
  const autoDecisions: Array<{ id: string; recommended: string; pref: string }> = [];
  let fullyAutoDecidable = true;
  for (const q of questions) {
    const qText = q.question || '';
    const marker = qText.match(MARKER_RE);
    if (!marker) { fullyAutoDecidable = false; break; }
    const questionId = marker[1]!;

    const pref = lookupPreference(slug, questionId);
    if (!pref.preference || pref.preference === 'always-ask') { fullyAutoDecidable = false; break; }

    // 只对注册表内的编号执行代答:门型(one-way/two-way)的唯一事实来源是注册表,
    // 未注册的标记编号没有可信门型,一律只观察——否则破坏性的临时编号问题
    // 会按 two-way 默认被代答掉
    const entry = registry[questionId];
    if (!entry) { fullyAutoDecidable = false; break; }
    if ((entry.door_type || 'two-way') === 'one-way') { fullyAutoDecidable = false; break; }

    if (/-split-/.test(questionId)) { fullyAutoDecidable = false; break; }

    const opts = optionLabels(q.options || []);
    const { recommended, ambiguous } = extractRecommended(qText, opts);
    if (!recommended || ambiguous) { fullyAutoDecidable = false; break; }
    autoDecisions.push({ id: questionId, recommended, pref: pref.preference });
  }

  if (!fullyAutoDecidable || autoDecisions.length === 0) { defer(); return; }

  for (let i = 0; i < autoDecisions.length; i++) {
    const d = autoDecisions[i]!;
    const q = questions[i]!;
    const summary = (q.question || '').replace(MARKER_RE, '').trim();
    const opts = optionLabels(q.options || []);
    // 每题的 tool_use_id 加 -q 序号:日志 CLI 按 source+tool_use_id 去重,
    // 一次调用带多题时不加后缀会只落第一条,其余全被当重复丢掉。
    // 先把 base 切到 120 给后缀留位:logAutoDecided 末尾会再 slice(128),超长 id 不预留会把 -qN 削掉。
    const perQuestionToolUseId = stdin.tool_use_id ? `${stdin.tool_use_id.slice(0, 120)}-q${i + 1}` : undefined;
    logAutoDecided(d.id, summary, d.recommended, opts.length, stdin.session_id, perQuestionToolUseId, stdin.cwd);
  }

  // 理由里回显真实偏好值:ask-only-for-one-way 的代答不能谎称成 never-ask
  const reasonLines = autoDecisions.map(
    (d) => `[plan-tune auto-decide] ${d.id} → ${d.recommended} (your ${d.pref} preference). Proceed with that option without re-prompting. Change with /plan-tune.`,
  );
  deny(reasonLines.join('\n'));
}

if (import.meta.main) { main().catch((e) => { logHookError(`main crash: ${(e as Error).message}`); defer(); }); }
