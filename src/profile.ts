// profile.ts — 每项目 profile.jsonl 读写(I3,SC-10)。薄封装:appendJsonl/readJsonl + schema 类型。
import { appendJsonl, readJsonl } from "./store.ts";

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
