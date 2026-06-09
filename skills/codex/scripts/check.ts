// check.ts — codex CLI 可用性探测(CLI+认证+版本),隶属 skills/codex/scripts/。
// 用法:bun skills/codex/scripts/check.ts
// 消费方契约:stdout = {available,exitCode,reason,version} JSON;exit 0=可用 / 1=未安装 / 2=认证失败 / 3=版本已知坏。
import { probeCodexBinary, probeCodexAuth, probeCodexVersion, CHECK_RESULT } from "../../../lib/external-check.ts";

function main(): void {
  try {
    const binary = probeCodexBinary();
    if (!binary.available) {
      process.stdout.write(JSON.stringify(binary));
      process.exit(CHECK_RESULT.NOT_INSTALLED);
    }

    const auth = probeCodexAuth();
    if (!auth.available) {
      process.stdout.write(JSON.stringify(auth));
      process.exit(CHECK_RESULT.AUTH_FAILED);
    }

    const version = probeCodexVersion();
    process.stdout.write(JSON.stringify(version));
    process.exit(version.exitCode);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stdout.write(JSON.stringify({
      available: false,
      exitCode: CHECK_RESULT.NOT_INSTALLED,
      reason: `probe error: ${msg}`,
    }));
    process.exit(CHECK_RESULT.NOT_INSTALLED);
  }
}

if (import.meta.main) {main();}
