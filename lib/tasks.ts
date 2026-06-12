// tasks.ts — 需求夹台账(tasks.jsonl)的行 schema + 纯校验/转换逻辑。
// 一行 = 一个任务(split 拆出,split 是台账唯一出生地);一需求夹一本账;
// 全行 done/close = 本需求结案(唯一事实源,无另外的墓碑文件)。
// 被主流程 skill 共享读写,逻辑落 lib;CLI 在 bin/sf-tasks.ts。

/** 进度单调档(顺序即推进方向)。close 不在此列:它是终态,任意档可转入。
 *  non-code 任务跳过 scenarios 档(todo 直接转 implement,canTransition 天然允许跳档)。 */
export const TASK_STATUS = ["todo", "scenarios", "implement", "review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUS)[number] | "close";

/** 任务干法闭集(行级开关:同一需求里不同任务可以是不同干法)。 */
const TASK_TYPES = ["feature", "change", "refactor"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

/** 工作轨道闭集。行级字段,缺省按 code 处理(fail-safe 取更严的轨道)。 */
export const TRACK_VALUES = ["code", "non-code"] as const;
export type Track = (typeof TRACK_VALUES)[number];

// 任务号 = 哑键:^T\d{3}$,账本内唯一、终身不变(重拆只改 group 不改号,防断引用)。
// 上限 T999:超过说明该拆成多个需求而不是更多任务(split 落账时报错引导)。
const TASK_ID_RE = /^T\d{3}$/;
// 全局时间规约:所有 jsonl 时间字段一律 YYYYMMDD-HHMMSS,无例外(同日多次操作靠秒级分先后);
// 合法性由 isValidStamp 判(形 + 历双验)。
// 组键 = ASCII 短横线串(组=分支单位+批次,纯执行概念,不拥有产物文件)。
const GROUP_RE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/** 台账一行:一个任务(14 字段)。 */
export interface Task {
  id: string;             // 任务号 ^T\d{3}$(哑键,终身不变)
  task_name: string;      // 这个任务干什么
  task_type: TaskType;    // 行级干法开关
  track?: Track;          // 工作轨道;缺省按 code 处理
  group: string;          // 组键(分支单位+批次)
  branch: string | null;  // 该组分支;implement 开工时批量盖,同组同值
  dt: string;             // 入账时刻(重拆补任务的唯一时间出处)
  updated: string;        // 最后改动本行的时刻
  deps: string[];         // 前置任务号;只许引本账内,防环
  files: string[];        // 动哪些文件(并行防撞 + 越界检查依据)
  verify: string[];       // 怎么证明干对(code=探测出的命令;non-code=检查步骤)
  why: string;            // 一句话理由+红线(自带干粮)
  status: TaskStatus;     // 进度档
  note: string | null;    // 卡点/豁免/裁撤原因(BLOCKED 重审的首轮要点也记这里)
}

/** status 在单调档里的序号;close 与非法值返回 -1。 */
export function statusRank(s: string): number {
  return (TASK_STATUS as readonly string[]).indexOf(s);
}

/** 是否合法 status(单调档之一或 close)。 */
export function isValidStatus(s: string): boolean {
  return s === "close" || statusRank(s) >= 0;
}

/**
 * 能否从 from 推进到 to:只许前进/跳档/同档;任意档可转 close;close 是终态不可再转。
 * 跳档合法是 non-code 轨道的依赖(todo 直接 implement)。
 * @returns true=允许
 */
export function canTransition(from: string, to: string): boolean {
  if (!isValidStatus(from) || !isValidStatus(to)) { return false; }
  if (from === "close") { return false; }       // close 终态
  if (to === "close") { return true; }           // 任意档可裁撤/放弃
  return statusRank(to) >= statusRank(from);     // 只前进/同档
}

/** 当前时刻 → 全局时间规约格式(YYYYMMDD-HHMMSS,本地时区)。CLI 盖 updated/dt 用。 */
export function nowStamp(d: Date = new Date()): string {
  const p = (n: number, w: number): string => String(n).padStart(w, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1, 2)}${p(d.getDate(), 2)}-${p(d.getHours(), 2)}${p(d.getMinutes(), 2)}${p(d.getSeconds(), 2)}`;
}

/**
 * 时间戳合法性:形(正则)+ 历(日历语义)双验。
 * 只验形会放过 13 月 32 日这类假日期——用 Date 反解再经 nowStamp 拼回,
 * 归一化后与原串不一致(13 月会滚成次年 1 月)即拒。台账 dt/updated 与需求号 datetime 共用。
 */
export function isValidStamp(s: string): boolean {
  const m = s.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/);
  if (!m) { return false; }
  const d = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
  return nowStamp(d) === s;
}

/** 字符串数组字段(files/verify/deps)的形状检查:数组 + 每项非空字符串。 */
function badStringArray(v: unknown): boolean {
  return !Array.isArray(v) || v.some((x) => typeof x !== "string" || x.trim().length === 0);
}

/** 校验单行任务的形状(14 字段逐一)。返回错误列表(空 = 合法)。 */
export function validateTask(rec: unknown): string[] {
  const errors: string[] = [];
  if (typeof rec !== "object" || rec === null) { return ["not an object"]; }
  const r = rec as Record<string, unknown>;
  const nonEmpty = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0;

  if (typeof r["id"] !== "string" || !TASK_ID_RE.test(r["id"])) {
    errors.push("id must match ^T\\d{3}$ (e.g. T001)");
  }
  if (!nonEmpty(r["task_name"])) { errors.push("task_name must be a non-empty string"); }
  if (!(TASK_TYPES as readonly string[]).includes(r["task_type"] as string)) {
    errors.push(`task_type must be one of ${TASK_TYPES.join("|")}`);
  }
  if (r["track"] !== undefined && !(TRACK_VALUES as readonly string[]).includes(r["track"] as string)) {
    errors.push(`track must be one of ${TRACK_VALUES.join("|")} when present`);
  }
  if (typeof r["group"] !== "string" || !GROUP_RE.test(r["group"])) {
    errors.push("group must be an ASCII dash key (e.g. kafka-offset)");
  }
  if (r["branch"] !== null && typeof r["branch"] !== "string") {
    errors.push("branch must be a string or null");
  }
  for (const k of ["dt", "updated"] as const) {
    if (typeof r[k] !== "string" || !isValidStamp(r[k] as string)) {
      errors.push(`${k} must be a real calendar time YYYYMMDD-HHMMSS`);
    }
  }
  if (badStringArray(r["deps"]) || (r["deps"] as string[]).some((d) => !TASK_ID_RE.test(d))) {
    errors.push("deps must be an array of task ids (^T\\d{3}$)");
  } else if ((r["deps"] as string[]).includes(r["id"] as string)) {
    errors.push("deps must not reference the row itself");
  }
  if (badStringArray(r["files"])) { errors.push("files must be an array of non-empty strings"); }
  if (badStringArray(r["verify"])) { errors.push("verify must be an array of non-empty strings"); }
  if (!nonEmpty(r["why"])) { errors.push("why must be a non-empty string"); }
  if (typeof r["status"] !== "string" || !isValidStatus(r["status"])) {
    errors.push(`status must be one of ${TASK_STATUS.join("|")}|close`);
  }
  if (r["note"] !== null && typeof r["note"] !== "string") {
    errors.push("note must be a string or null");
  }
  return errors;
}

/** deps 有向图找环(DFS 三色标记)。返回环上的任务号(无环 → 空)。 */
function findCycle(rows: Task[]): string[] {
  const deps = new Map(rows.map((r) => [r.id, r.deps ?? []]));
  const state = new Map<string, 0 | 1 | 2>(); // 0=未访 1=在栈 2=已完
  const cycle: string[] = [];
  const visit = (id: string): boolean => {
    state.set(id, 1);
    for (const d of deps.get(id) ?? []) {
      const s = state.get(d) ?? 0;
      if (s === 1) { cycle.push(id, d); return true; }
      if (s === 0 && deps.has(d) && visit(d)) { return true; }
    }
    state.set(id, 2);
    return false;
  };
  for (const r of rows) {
    if ((state.get(r.id) ?? 0) === 0 && visit(r.id)) { break; }
  }
  return cycle;
}

/**
 * 校验整账:逐行形状 + id 全局唯一 + deps 只许引本账内 + 防环 + 残引
 * (存活行的前置被裁 = 残引,堵"建在被裁前提上照常开工"的洞;done/close 行不算)。
 * @param records 已逐行 JSON.parse 的对象
 * @param malformedLines parseJsonlLines 报的坏 JSON 行说明
 */
export function validateTasks(records: unknown[], malformedLines: string[]): string[] {
  const errors: string[] = [...malformedLines];
  const seenIds = new Set<string>();
  records.forEach((rec, i) => {
    const row = i + 1;
    for (const e of validateTask(rec)) { errors.push(`row ${row}: ${e}`); }
    const id = (rec as Record<string, unknown> | null)?.["id"];
    if (typeof id === "string" && id.length > 0) {
      if (seenIds.has(id)) { errors.push(`row ${row}: duplicate id "${id}"`); }
      seenIds.add(id);
    }
  });
  // 图级检查只在全行形状合法时跑(坏行的 deps 不可信,先报形状错)
  if (errors.length > 0) { return errors; }
  const rows = records as Task[];
  const live = (s: TaskStatus): boolean => s !== "done" && s !== "close";
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    for (const d of r.deps) {
      const target = byId.get(d);
      if (!target) {
        errors.push(`task ${r.id}: deps references "${d}" which is not in this ledger`);
      } else if (target.status === "close" && live(r.status)) {
        errors.push(`task ${r.id}: deps references closed task "${d}" — fix deps in the same re-split`);
      }
    }
  }
  const cycle = findCycle(rows);
  if (cycle.length > 0) { errors.push(`deps cycle detected: ${cycle.join(" → ")}`); }
  return errors;
}

/** 裁撤(close)某任务前的残引检查:返回仍依赖它的存活行任务号(非空 = 必须先改完依赖方 deps)。 */
export function closeBlockers(rows: Task[], id: string): string[] {
  return rows
    .filter((r) => r.status !== "done" && r.status !== "close")
    .filter((r) => r.deps.includes(id))
    .map((r) => r.id);
}

/** 推导是否走代码路径:--code 显式强制 > 行级 track > 缺省 fail-safe 取更严的 code。 */
export function deriveCode(track: string | undefined, codeFlag: boolean): boolean {
  if (codeFlag) { return true; }
  if (track) { return track === "code"; }
  return true;
}

/** 改动文件是否落在任务 files[] 并集内:条目以 / 结尾按目录前缀匹配,否则精确匹配。
 *  返回越界文件列表(空 = 全部在界内)。合并门与 commit-msg 闸共用。 */
export function withinScope(changed: string[], allowed: string[]): string[] {
  const offenders: string[] = [];
  for (const f of changed) {
    const ok = allowed.some((a) => (a.endsWith("/") ? f.startsWith(a) : f === a));
    if (!ok) { offenders.push(f); }
  }
  return offenders;
}
