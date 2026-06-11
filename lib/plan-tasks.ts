// plan-tasks.ts — 总台账(plan-tasks.jsonl)的 schema + 纯校验/转换逻辑。
// 一行 = 一个 initiative;承载:关联同需求的所有产物(artifacts 指针)、进度(status)、大需求拆分(多行)。
// 被所有主流程 skill 读(真共享件),故逻辑落 lib;CLI 在 bin/sf-plan-tasks.ts。

/** 进度单调档(顺序即推进方向)。close 不在此列:它是终态,任意档可转入。 */
export const PLAN_STATUS = [
  "todo", "planning", "reviewed", "scenarios-ready", "implementing", "reviewing", "done",
] as const;
export type PlanStatus = (typeof PLAN_STATUS)[number] | "close";

/** 产物指针的合法键(各阶段产物各一个槽,值为相对 projects/{slug}/ 的路径)。 */
export const ARTIFACT_KEYS = [
  "design_doc", "scenarios", "plan_review", "tech_review", "autoplan", "implement", "review", "retro",
] as const;
export type ArtifactKey = (typeof ARTIFACT_KEYS)[number];

/** 台账一行:一个 initiative。 */
export interface PlanTask {
  id: string;                                   // 唯一主键(如 I1)
  title: string;                                // 这个需求/子需求是啥
  dt: string;                                   // 创建时间(基本-ISO)
  status: PlanStatus;                           // 进度档
  artifacts: Partial<Record<ArtifactKey, string>>; // 各阶段产物路径指针
  supersedes?: string;                          // C7:中途变更时指向被取代的旧 design doc / initiative
}

/** status 在单调档里的序号;close 与非法值返回 -1。 */
export function statusRank(s: string): number {
  return (PLAN_STATUS as readonly string[]).indexOf(s);
}

/** 是否合法 status(单调档之一或 close)。 */
export function isValidStatus(s: string): boolean {
  return s === "close" || statusRank(s) >= 0;
}

/**
 * 能否从 from 推进到 to:只许前进或同档;任意档可转 close;close 是终态不可再转。
 * @returns true=允许
 */
export function canTransition(from: string, to: string): boolean {
  if (!isValidStatus(from) || !isValidStatus(to)) { return false; }
  if (from === "close") { return false; }       // close 终态
  if (to === "close") { return true; }           // 任意档可放弃
  return statusRank(to) >= statusRank(from);     // 只前进/同档
}

/** 校验单行 PlanTask 的形状。返回错误列表(空 = 合法)。 */
export function validatePlanTask(rec: unknown): string[] {
  const errors: string[] = [];
  if (typeof rec !== "object" || rec === null) { return ["not an object"]; }
  const r = rec as Record<string, unknown>;
  const nonEmpty = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0;
  if (!nonEmpty(r["id"])) { errors.push("id must be a non-empty string"); }
  if (!nonEmpty(r["title"])) { errors.push("title must be a non-empty string"); }
  if (!nonEmpty(r["dt"])) { errors.push("dt must be a non-empty string"); }
  if (typeof r["status"] !== "string" || !isValidStatus(r["status"])) {
    errors.push(`status must be one of ${PLAN_STATUS.join("|")}|close`);
  }
  const a = r["artifacts"];
  if (typeof a !== "object" || a === null) {
    errors.push("artifacts must be an object");
  } else {
    for (const [k, v] of Object.entries(a)) {
      if (!(ARTIFACT_KEYS as readonly string[]).includes(k)) {
        errors.push(`unknown artifact key "${k}"`);
      } else if (typeof v !== "string" || v.length === 0) {
        errors.push(`artifact "${k}" must be a non-empty string path`);
      }
    }
  }
  if (r["supersedes"] !== undefined && typeof r["supersedes"] !== "string") {
    errors.push("supersedes must be a string when present");
  }
  return errors;
}

/**
 * 校验整文件:逐行 + id 全局唯一。坏 JSON 行说明直接计入错误。
 * @param records 已逐行 JSON.parse 的对象
 * @param malformedLines parseJsonlLines 报的坏 JSON 行说明
 */
export function validatePlanTasks(records: unknown[], malformedLines: string[]): string[] {
  const errors: string[] = [...malformedLines];
  const seenIds = new Set<string>();
  records.forEach((rec, i) => {
    const row = i + 1;
    for (const e of validatePlanTask(rec)) { errors.push(`row ${row}: ${e}`); }
    const id = (rec as Record<string, unknown> | null)?.["id"];
    if (typeof id === "string" && id.length > 0) {
      if (seenIds.has(id)) { errors.push(`row ${row}: duplicate id "${id}"`); }
      seenIds.add(id);
    }
  });
  return errors;
}

/** 门禁判定结果。 */
export interface GateVerdict {
  ok: boolean;
  reason?: string; // FAIL 时给人看的原因
}

/**
 * SC-8 门禁:某 initiative 的 status 达到 minStatus 档 + 对应阶段产物存在 → PASS。
 * @param task 台账行
 * @param minStatus 该阶段要求的最低 status 档
 * @param artifactKey 该阶段要求存在的产物键;null = 不要求产物,只看 status 档
 * @param fileExists 产物是否存在的判定(注入,便于测试 + 由 CLI 传入真实 fs)
 */
export function gateVerdict(
  task: PlanTask,
  minStatus: PlanStatus,
  artifactKey: ArtifactKey | null,
  fileExists: (path: string) => boolean,
): GateVerdict {
  if (statusRank(task.status) < statusRank(minStatus)) {
    return { ok: false, reason: `status "${task.status}" below required "${minStatus}"` };
  }
  if (artifactKey !== null) {
    const path = task.artifacts[artifactKey];
    if (!path) { return { ok: false, reason: `missing artifact pointer "${artifactKey}"` }; }
    if (!fileExists(path)) { return { ok: false, reason: `artifact file not found: ${path}` }; }
  }
  return { ok: true };
}
