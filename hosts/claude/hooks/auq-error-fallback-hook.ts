#!/usr/bin/env bun
/**
 * PostToolUse hook for AskUserQuestion — AUQ-failure prose fallback.
 * When an AUQ call returns an error / missing result, injects additionalContext
 * reminding the model to use the prose fallback per SESSION_KIND.
 * Always exits 0. Errors land in ~/.parax/hook-errors.log.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawnSync } from 'child_process';

interface HookStdin { hook_event_name?: string; tool_name?: string; tool_response?: unknown; cwd?: string; }

/** 本钩子的输出必须回显触发它的事件名(宿主按事件名校验),仅认这两种。 */
type FallbackEvent = 'PostToolUse' | 'PostToolUseFailure';

function stateRoot(): string { return process.env.PARAX_STATE_ROOT || path.join(os.homedir(), '.parax'); }

function logHookError(msg: string): void {
  try { const sr = stateRoot(); fs.mkdirSync(sr, { recursive: true });
    fs.appendFileSync(path.join(sr, 'hook-errors.log'), `${new Date().toISOString()} auq-error-fallback-hook: ${msg}\n`); } catch {}
}

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let buf = ''; process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (c) => (buf += c)); process.stdin.on('end', () => resolve(buf));
    process.stdin.on('error', () => resolve(buf)); setTimeout(() => resolve(buf), 2000);
  });
}

// 同一个钩子同时挂在成功(PostToolUse)与失败(PostToolUseFailure)两个事件上,
// 事件名写死会与实际触发事件对不上,宿主可能拒收——必须回显 stdin 的事件名
function resolveEvent(stdin: HookStdin): FallbackEvent {
  return stdin.hook_event_name === 'PostToolUseFailure' ? 'PostToolUseFailure' : 'PostToolUse';
}

function defer(ev: FallbackEvent): void { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: ev } })); process.exit(0); }

function inject(ev: FallbackEvent, additionalContext: string): void {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: ev, additionalContext } })); process.exit(0);
}

export function isErrorResponse(response: unknown): boolean {
  if (response === null || response === undefined) return true;
  if (typeof response === 'string') {
    const s = response.trim();
    if (s === '') return true;
    return /tool result missing/i.test(s);
  }
  if (typeof response === 'object') {
    const rec = response as Record<string, unknown>;
    if (rec.is_error === true || rec.isError === true) return true;
    if (typeof rec.error === 'string' && rec.error.trim() !== '') return true;
    const content = rec.content;
    if (typeof content === 'string') return /tool result missing/i.test(content);
    if (Array.isArray(content)) {
      const text = content.map((c) => (typeof c === 'string' ? c : (c as Record<string, unknown>)?.text ?? '')).join(' ');
      return /tool result missing/i.test(text);
    }
  }
  return false;
}

/** 探测会话类型(spawned | headless | interactive),fallback=interactive。 */
export function sessionKind(cwd?: string): 'spawned' | 'headless' | 'interactive' {
  try {
    const here = path.dirname(new URL(import.meta.url).pathname);
    const bin = path.resolve(here, '..', '..', '..', 'bin', 'parax-session-kind');
    const res = spawnSync('bun', [bin], { encoding: 'utf-8', timeout: 3000, cwd: cwd && fs.existsSync(cwd) ? cwd : undefined });
    const out = (res.stdout || '').trim();
    if (out === 'spawned' || out === 'headless' || out === 'interactive') return out;
  } catch (e) { logHookError(`sessionKind: ${(e as Error).message}`); }
  return 'interactive';
}

export function directiveFor(kind: 'spawned' | 'headless' | 'interactive'): string {
  const lead = 'The AskUserQuestion call did not return a usable answer (error / missing result). Per the failure-fallback rule: ';
  switch (kind) {
    case 'spawned': return lead + 'SESSION_KIND=spawned — auto-choose the recommended option. Do not emit prose, do not BLOCK.';
    case 'headless': return lead + 'SESSION_KIND=headless — BLOCKED; no human can answer.';
    case 'interactive': default:
      return lead + 'SESSION_KIND=interactive — render the decision as PROSE: ELI10, Recommendation, one paragraph per choice with Completeness and (recommended) marker. Tell user to reply with a letter, then STOP.';
  }
}

async function main(): Promise<void> {
  const raw = await readStdin();
  if (!raw.trim()) return defer('PostToolUse');
  let stdin: HookStdin;
  try { stdin = JSON.parse(raw); } catch (e) { logHookError(`stdin parse: ${(e as Error).message}`); return defer('PostToolUse'); }

  const ev = resolveEvent(stdin);
  const toolName = stdin.tool_name || '';
  if (toolName !== 'AskUserQuestion' && !/^mcp__.+__AskUserQuestion$/.test(toolName)) return defer(ev);
  if (!isErrorResponse(stdin.tool_response)) return defer(ev);

  inject(ev, directiveFor(sessionKind(stdin.cwd)));
}

if (import.meta.main) { main().catch((e) => { logHookError(`main crash: ${(e as Error).message}`); defer('PostToolUse'); }); }
