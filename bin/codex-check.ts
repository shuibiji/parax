/**
 * @fileoverview codex 探活(CLI+认证+版本)。stdout=JSON {available,exitCode,...}。
 * 用法: bun codex-check.ts
 */
import {
  probeCodexBinary,
  probeCodexAuth,
  probeCodexVersion,
  CHECK_RESULT,
} from "../lib/codex-probe.ts";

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
  process.stdout.write(
    JSON.stringify({
      available: false,
      exitCode: CHECK_RESULT.NOT_INSTALLED,
      reason: `probe error: ${msg}`,
    }),
  );
  process.exit(CHECK_RESULT.NOT_INSTALLED);
}
