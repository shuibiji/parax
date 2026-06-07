// sf-artifact-name.ts — bin 命令(P1):构造 .md 产物文件名(SC-8,走 buildArtifactName 不手拼)。
// 用法:bun sf-artifact-name.ts <type> <datetime> <pid> <user> <branch>
// 消费方契约:stdout = 文件名(exit 0);非法 type / 空 datetime → buildArtifactName 抛错,exit 非零。
import { buildArtifactName } from "../lib/contracts.ts";
import type { ArtifactNameParts } from "../lib/contracts.ts";

/** 位置参数 → ArtifactNameParts → buildArtifactName → stdout。抛错则非零退出。 */
function main(): void {
  const [type, datetime, pid, user, branch] = process.argv.slice(2);
  const parts = {
    type: type as ArtifactNameParts["type"],
    datetime: datetime ?? "",
    pid: pid ?? "",
    user: user ?? "",
    branch: branch ?? "",
  };
  // buildArtifactName 对非法 type / 空 datetime 抛 RangeError → 未捕获 → Bun 非零退出(符合 S2.2 反例)。
  process.stdout.write(buildArtifactName(parts));
}

if (import.meta.main) {main();}
