// sf-profile-append.ts — bin 命令(P3,SC-4/SC-10):追加一条 profile 记录(plan 写)。
// 用法:bun sf-profile-append.ts <slug> <json>
// 消费方契约:JSON 解析成功 → 追加到 projects/{slug}/profile.jsonl(exit 0);非法 JSON → stderr + exit 1。
// profile schema + 读写内联(单消费者);路径走 lib src/paths.ts,jsonl 走 lib src/store.ts。
import { profilePath } from "../paths.ts";
import { appendJsonl, readJsonl } from "../store.ts";

export interface ProfileRecord {
  date: string;
  project_slug: string;
  session_count: number;
  topic: string;
  design_doc: string;
  type: "new" | "expand" | "refactor" | "bugfix";
  challenged: boolean;
}

/** 追加一条 profile 记录(file = 已解析的 profilePath)。 */
export function appendProfile(file: string, rec: ProfileRecord): void {
  appendJsonl(file, rec);
}

/** 读全部 profile 记录(缺/坏行由 store 兜底)。 */
export function readProfiles(file: string): ProfileRecord[] {
  return readJsonl(file) as ProfileRecord[];
}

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
