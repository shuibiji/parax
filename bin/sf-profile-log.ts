// sf-profile-log.ts — 追加一条 profile 记录(plan 阶段写)。
// 用法:bun sf-profile-log.ts <slug> <json>
// 消费方契约:校验通过 → 追加到 projects/{slug}/profile.jsonl(exit 0);
//   非法 JSON 或字段不合法 → stderr 报错 + exit 1(fail-closed,不落坏数据)。
// profile schema + 读写内联(单消费者);路径走 lib/paths.ts,jsonl 走 lib/store.ts。
import { profilePath } from "../lib/paths.ts";
import { appendJsonl } from "../lib/store.ts";
import { DESIGN_TYPES, type DesignType } from "../lib/design-header.ts";

// 软日志:无代码消费任何字段,仅会话恢复时由 agent 读最近几条回顾上下文。
// 校验只为挡脏数据,不驱动任何门禁。
export interface ProfileRecord {
  date: string;          // 这次会话日期
  project_slug: string;  // 项目标识(slug)
  session_count: number; // 该项目第几次会话(累计)
  topic: string;         // 这次干啥,一句话
  design_doc: string;    // 关联/产出的设计文档文件名(可空串)
  type: DesignType;      // 工作性质,与 design 头同一套(feature/change/refactor),单一来源
  challenged: boolean;   // 这次有没有走质疑前提那步
}

/**
 * 校验 ProfileRecord 形状:字段齐全、类型正确。LLM 现攒的 payload 在入口兜住,非法即拒。
 * @param rec 解析自 JSON 的待写记录(类型未经运行时确认)
 * @throws RangeError 任一字段缺失或类型/取值非法
 */
export function validateProfile(rec: ProfileRecord): void {
  const nonEmpty = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0;
  if (!nonEmpty(rec.date)) {
    throw new RangeError("profile: date required (non-empty string)");
  }
  if (!nonEmpty(rec.project_slug)) {
    throw new RangeError("profile: project_slug required (non-empty string)");
  }
  if (!Number.isInteger(rec.session_count) || rec.session_count < 0) {
    throw new RangeError(`profile: session_count must be a non-negative integer, got ${rec.session_count}`);
  }
  if (!nonEmpty(rec.topic)) {
    throw new RangeError("profile: topic required (non-empty string)");
  }
  if (typeof rec.design_doc !== "string") {
    throw new RangeError("profile: design_doc must be a string");
  }
  if (!(DESIGN_TYPES as readonly string[]).includes(rec.type)) {
    throw new RangeError(`profile: illegal type "${rec.type}" (allowed: ${DESIGN_TYPES.join("|")})`);
  }
  if (typeof rec.challenged !== "boolean") {
    throw new RangeError("profile: challenged must be a boolean");
  }
}

/** 校验后追加一条 profile 记录(file = 已解析的 profilePath)。 */
export function appendProfile(file: string, rec: ProfileRecord): void {
  validateProfile(rec);
  appendJsonl(file, rec);
}

function main(): void {
  const slug = process.argv[2] ?? "";
  const raw = process.argv[3] ?? "";
  let rec: ProfileRecord;
  try {
    rec = JSON.parse(raw) as ProfileRecord;
  } catch {
    process.stderr.write("sf-profile-log: invalid JSON\n");
    process.exit(1);
  }
  try {
    appendProfile(profilePath(slug), rec); // 内含 validateProfile,非法即抛
  } catch (e) {
    process.stderr.write(`sf-profile-log: ${(e as Error).message}\n`);
    process.exit(1);
  }
}

if (import.meta.main) {main();}
