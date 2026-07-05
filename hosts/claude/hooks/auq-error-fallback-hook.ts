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

interface HookStdin { tool_name?: string; tool_response?: unknown; cwd?: string; }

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

function defer(): void { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse' } })); process.exit(0); }

function inject(additionalContext: string): void {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } })); process.exit(0);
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
  if (!raw.trim()) return defer();
  let stdin: HookStdin;
  try { stdin = JSON.parse(raw); } catch (e) { logHookError(`stdin parse: ${(e as Error).message}`); return defer(); }

  const toolName = stdin.tool_name || '';
  if (toolName !== 'AskUserQuestion' && !/^mcp__.+__AskUserQuestion$/.test(toolName)) return defer();
  if (!isErrorResponse(stdin.tool_response)) return defer();

  inject(directiveFor('interactive'));
}

if (import.meta.main) { main().catch((e) => { logHookError(`main crash: ${(e as Error).message}`); defer(); }); }
