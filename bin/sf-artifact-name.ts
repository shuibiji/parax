// sf-artifact-name.ts — 构造产物文件名(走 buildArtifactName,不手拼)。
// 用法:bun sf-artifact-name.ts <type> <user> <branch> <datetime>
// 消费方契约:stdout = 文件名(exit 0);非法 type / 空 datetime → buildArtifactName 抛错,exit 非零。
import { buildArtifactName } from "../lib/artifact-name.ts";
import type { ArtifactNameParts } from "../lib/artifact-name.ts";

/** 位置参数 → ArtifactNameParts → buildArtifactName → stdout。抛错则非零退出。 */
function main(): void {
  const [type, user, branch, datetime] = process.argv.slice(2);
  const parts = {
    type: type as ArtifactNameParts["type"],
    user: user ?? "",
    branch: branch ?? "",
    datetime: datetime ?? "",
  };
  process.stdout.write(buildArtifactName(parts));
}

if (import.meta.main) {main();}
