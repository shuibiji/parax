// sf-requirement-init.ts — 生成需求号并创建需求夹(plan Step 6 的落盘起点)。
// 用法:bun sf-requirement-init.ts <slug> <feature|refactor|fix> <branch> [user] [datetime]
//   user 缺省取环境 USER;datetime 缺省取当前时刻(YYYYMMDD-HHMMSS)。
// 行为:在 projects/{slug}/ 下建需求夹(非递归 mkdir——同秒撞名绝不静默合并进旧夹,
//   缺省时间时秒级递增重试,显式给了时间则直接报错)。
// 消费方契约:stdout = 需求号(exit 0);参数非法/撞名不可解 → exit 1。
import { mkdirSync } from "node:fs";
import { buildRequirementId, requirementDir, type RequirementType } from "../lib/requirement.ts";
import { projectDir } from "../lib/paths.ts";
import { expandTilde } from "../lib/store.ts";
import { nowStamp } from "../lib/requirement.ts";

/** 报错退出(不返回)。 */
function die(msg: string): never {
  process.stderr.write(`sf-requirement-init: ${msg}\n`);
  process.exit(1);
}

/** 非递归建夹:父目录(projects/{slug})可以 recursive 先备好,需求夹本身必须独占新建。 */
function makeRequirementDir(slug: string, requirement: string): boolean {
  mkdirSync(expandTilde(projectDir(slug)), { recursive: true });
  try {
    mkdirSync(expandTilde(requirementDir(slug, requirement))); // 非 -p:已存在 → EEXIST
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") { return false; }
    throw e;
  }
}

/** 秒级时间戳 +n 秒(撞名重取用;时间戳是身份不是时钟,递增即换号)。 */
function bumpSeconds(datetime: string, n: number): string {
  const m = datetime.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/)!;
  const d = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]! + n);
  return nowStamp(d);
}

function main(): void {
  const slug = process.argv[2] ?? "";
  const type = (process.argv[3] ?? "") as RequirementType;
  const branch = process.argv[4] ?? "";
  const user = process.argv[5] ?? process.env["USER"] ?? "";
  const givenDt = process.argv[6];
  if (slug.trim().length === 0) { die("slug must be non-empty"); }

  let requirement: string;
  try {
    requirement = buildRequirementId({ user, type, branch, datetime: givenDt ?? nowStamp() });
  } catch (e) { die((e as Error).message); }

  if (makeRequirementDir(slug, requirement)) {
    process.stdout.write(requirement);
    return;
  }
  // 撞名:显式时间 = 调用方指定的身份,不替它换号;缺省时间 = 秒级递增重试(最多 3 次)
  if (givenDt !== undefined) { die(`requirement dir already exists: ${requirement}`); }
  for (let i = 1; i <= 3; i++) {
    const retry = buildRequirementId({ user, type, branch, datetime: bumpSeconds(requirement.slice(-15), i) });
    if (makeRequirementDir(slug, retry)) {
      process.stdout.write(retry);
      return;
    }
  }
  die(`requirement dir collision not resolvable: ${requirement}`);
}

if (import.meta.main) { main(); }
