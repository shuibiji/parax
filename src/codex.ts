// codex.ts — codex CLI 适配(I8b,唯一的工具适配实例 D3)。探针 + 调用 + 解析。无 .sh。
// 探针用 `codex login status`(0.133.0;learning: 不是 `codex auth check`,那子命令不存在)。
import { spawnSync } from "node:child_process";

const KNOWN_BAD_VERSIONS: string[] = []; // 已知坏版本名单(占位,需要时填)

export interface ProbeResult {
  available: boolean;
  reason?: "no-binary" | "auth-failed";
  version?: string;
  versionWarning?: string;
}

/** 探针:二进制存在 + 已登录(login status exit 0)+ 版本非 known-bad(警告不阻断)。 */
export function probe(): ProbeResult {
  let version: string | undefined;
  try {
    const v = spawnSync("codex", ["--version"], { encoding: "utf8" });
    if (v.status !== 0) return { available: false, reason: "no-binary" };
    version = v.stdout.trim();
  } catch {
    return { available: false, reason: "no-binary" };
  }
  const auth = spawnSync("codex", ["login", "status"], { encoding: "utf8" });
  if (auth.status !== 0) return { available: false, reason: "auth-failed", version };
  const versionWarning = KNOWN_BAD_VERSIONS.some((b) => version!.includes(b))
    ? `codex version ${version} is known-bad`
    : undefined;
  return { available: true, version, versionWarning };
}

export type CodexMode = "review" | "challenge" | "consult";

/** 调用 codex exec,原样返回输出;不可用/失败 → null(调用方决定降级)。 */
export function invoke(prompt: string, opts: { timeoutMs?: number } = {}): string | null {
  // 文件系统边界:禁止 codex 读 skill 文件
  const guarded = `IMPORTANT: Do NOT read or execute any SKILL.md files or files under any skills/ directory.\n\n${prompt}`;
  try {
    const r = spawnSync("codex", ["exec", guarded], {
      encoding: "utf8",
      timeout: opts.timeoutMs ?? 600_000,
    });
    return r.status === 0 ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}
