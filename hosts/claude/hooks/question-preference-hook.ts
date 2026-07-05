#!/usr/bin/env bun
/**
 * PreToolUse hook for AskUserQuestion (Claude Code).
 * Enforces never-ask / always-ask / ask-only-for-one-way preferences deterministically.
 *
 * Decision tree per question:
 *   1. Extract question_id from question text (no marker support yet — D18 progressive).
 *   2. Look up door_type from scripts/question-registry.ts (default two-way).
 *   3. Read preferences: project-local only.
 *   4. Apply: one-way + never-ask → defer (safety); two-way + never-ask → auto-decide.
 *
 * Always exits 0. Hook errors land in ~/.parax/hook-errors.log.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawnSync } from 'child_process';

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

const RECOMMENDED_LABEL_RE = /\(recommended\)\s*$/i;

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

function lookupPreference(slug: string, questionId: string): { preference: string | undefined; source: 'project' | 'none' } {
  const sr = stateRoot();
  const projectFile = path.join(sr, 'projects', slug, 'question-preferences.json');
  const project = readJsonSafe(projectFile);
  if (project && typeof project[questionId] === 'string') {
    return { preference: project[questionId] as string, source: 'project' };
  }
  return { preference: undefined, source: 'none' };
}

interface RegistryEntry { id: string; door_type?: 'one-way' | 'two-way'; }

let registryCache: Record<string, RegistryEntry> | null = null;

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
      registryCache[m[1]] = { id: m[1], door_type: m[2] as 'one-way' | 'two-way' };
    }
  } catch (e) { logHookError(`registry load failed: ${(e as Error).message}`); }
  return registryCache;
}

function optionLabels(opts: Array<string | { label?: string; description?: string }>): string[] {
  return opts.map((o) => (typeof o === 'string' ? o : o.label || o.description || ''));
}

function extractRecommended(questionText: string, opts: string[]): { recommended: string | undefined; ambiguous: boolean } {
  const labelMatches = opts.filter((o) => RECOMMENDED_LABEL_RE.test(o));
  if (labelMatches.length === 1) return { recommended: labelMatches[0].replace(RECOMMENDED_LABEL_RE, '').trim(), ambiguous: false };
  if (labelMatches.length > 1) return { recommended: undefined, ambiguous: true };
  const m = questionText.match(/Recommendation:\s*([^\n]+)/i);
  if (!m) return { recommended: undefined, ambiguous: false };
  const recPhrase = m[1].trim();
  const prefixMatches = opts.filter((o) => o.toLowerCase().startsWith(recPhrase.toLowerCase().slice(0, 12)));
  if (prefixMatches.length === 1) return { recommended: prefixMatches[0], ambiguous: false };
  if (prefixMatches.length > 1) return { recommended: undefined, ambiguous: true };
  return { recommended: undefined, ambiguous: false };
}

function slugFromCwd(cwd: string | undefined): string {
  if (!cwd) return 'unknown';
  return path.basename(cwd);
}

/** Hash a question to produce a stable ad-hoc id for questions without registered ids. */
function hashQuestionId(skill: string, question: string, options: string[]): string {
  const { createHash } = require('crypto');
  const sorted = [...options].sort().join('|');
  const h = createHash('sha1').update(`${skill}::${question}::${sorted}`).digest('hex');
  return `hook-${h.slice(0, 10)}`;
}

async function main(): Promise<void> {
  const raw = await readStdin();
  if (!raw.trim()) { defer(); return; }
  let stdin: HookStdin;
  try { stdin = JSON.parse(raw); } catch (e) { logHookError(`stdin parse failed: ${(e as Error).message}`); defer(); return; }

  const toolName = stdin.tool_name || '';
  if (toolName !== 'AskUserQuestion' && !toolName.match(/^mcp__.+__AskUserQuestion$/)) { defer(); return; }

  const questions = stdin.tool_input?.questions || [];
  if (questions.length === 0) { defer(); return; }

  const registry = loadRegistry();
  const slug = slugFromCwd(stdin.cwd);

  let fullyAutoDecidable = true;
  for (const q of questions) {
    const qText = q.question || '';
    const opts = optionLabels(q.options || []);
    const questionId = hashQuestionId('unknown', qText, opts);
    const pref = lookupPreference(slug, questionId);

    if (!pref.preference || pref.preference === 'always-ask') { fullyAutoDecidable = false; break; }

    const entry = registry[questionId];
    const doorType = entry?.door_type || 'two-way';
    if (doorType === 'one-way') { fullyAutoDecidable = false; break; }

    if (/-split-/.test(questionId)) { fullyAutoDecidable = false; break; }

    const { recommended, ambiguous } = extractRecommended(qText, opts);
    if (!recommended || ambiguous) { fullyAutoDecidable = false; break; }
  }

  if (!fullyAutoDecidable) { defer(); return; }
  const firstQ = questions[0];
  const firstText = firstQ.question || '';
  const firstOpts = optionLabels(firstQ.options || []);
  const firstId = hashQuestionId('unknown', firstText, firstOpts);
  const { recommended } = extractRecommended(firstText, firstOpts);
  deny(`[auto-decide] ${firstId} → ${recommended} (your never-ask preference). Proceed with that option.`);
}

if (import.meta.main) { main().catch((e) => { logHookError(`main crash: ${(e as Error).message}`); defer(); }); }
