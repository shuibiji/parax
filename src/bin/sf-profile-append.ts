// sf-profile-append.ts — bin 命令(P3,SC-4):追加一条 profile 记录(plan 写)。
// 用法:bun sf-profile-append.ts <slug> <json>
// 消费方契约:JSON 解析成功 → 追加到 projects/{slug}/profile.jsonl(exit 0);非法 JSON → stderr + exit 1。
import { profilePath } from "../paths.ts";
import { appendProfile } from "../profile.ts";
import type { ProfileRecord } from "../profile.ts";

function main(): void {
  const slug = process.argv[2] ?? "";
  const raw = process.argv[3] ?? "";
  let rec: ProfileRecord;
  try {
    rec = JSON.parse(raw) as ProfileRecord;
  } catch {
    process.stderr.write("sf-profile-append: invalid JSON\n");
    process.exit(1);
  }
  appendProfile(profilePath(slug), rec);
}

if (import.meta.main) main();
