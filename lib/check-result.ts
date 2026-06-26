/**
 * @fileoverview 通用外部工具探活契约:探测结论码 + 结果类型 + 版本黑名单。
 * 消费方:lib/codex-probe.ts(codex 探活链)、bin/codegraph.ts(codegraph 探活)、测试。
 * 独立成文件是因为 codegraph 也用 CHECK_RESULT——不应该为了拿一个状态码去 import codex 适配器。
 */

/** 探测结果:是否可用、退出码、原因说明、探测到的版本(可选)。 */
export interface CheckResult {
  available: boolean;
  exitCode: number;
  reason?: string;
  version?: string;
}

/** 探测结论:可用 / 未安装 / 认证失败 / 版本已知坏。 */
export const CHECK_RESULT = {
  AVAILABLE: 0,
  NOT_INSTALLED: 1,
  AUTH_FAILED: 2,
  VERSION_KNOWN_BAD: 3,
} as const;

/** codex 已知坏版本:这几个版本有 stdin 死锁。
 *  与 SF 直接相关——run.ts 用 stdin('-')传 prompt,装到这些版本会卡死。遇新坏版本往里加。 */
export const KNOWN_BAD_VERSIONS: string[] = ["0.120.0", "0.120.1", "0.120.2"];
