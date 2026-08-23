/**
 * @fileoverview 任务记录的写端 ↔ 读端，端到端串起来真跑。
 *
 * `plan-eng-review` 用 jq 往 `tasks-*.jsonl` 写任务记录；`autoplan` 把这些文件
 * 汇总成 plan.md 的 `## Implementation Tasks`。两段散文各写各的字段名，
 * **中间没有任何代码把关** —— 写端多写一个字段没人拦，少写一个也没人拦，
 * 而少的那个会让读端把整批任务判成 MALFORMED 并拒绝覆写。
 *
 * 这一份不是分别测两端（那已由 `test/autoplan-aggregation-run.test.ts` 覆盖读端），
 * 而是**把写端产出的记录直接喂给读端**：
 *
 *     plan-eng-review 的 jq 块  →  tasks-*.jsonl  →  autoplan 的汇总块
 *
 * 真串起来才发现得了字段名对不上 —— 分别测两端时，两边各自用自己那套名字造数据，
 * 永远发现不了它们其实不是同一套。
 *
 * 同文件也从生成产物抽取 npm 身份闸的 bash 真跑，验证远端包身份不一致时拒绝升级。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {npmStub, FOREIGN_NPM_PACKAGE, type NpmStub} from "./helpers/npm-stub.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 从产物现抽以某行开头的 bash 块。抽不到就抛。 */
function extractBlock(file: string, startsWith: string): string {
    const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
    const start = lines.findIndex((l) => l.startsWith(startsWith));
    if (start < 0) {
        throw new Error(`${file} 里抽不到以「${startsWith}」开头的 bash 块`);
    }
    const end = lines.findIndex((l, i) => i > start && l.trim() === "```");
    if (end < 0) {
        throw new Error(`${file} 的「${startsWith}」那段没有结束围栏`);
    }
    return lines.slice(start, end).join("\n");
}

let home = "";
let repo = UNINITIALIZED_DIR;
let npm: NpmStub;

function sh(script: string): {out: string; code: number} {
    const p = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        // 身份闸用例必须离线运行，避免测试结果受 registry 和网络状态影响。
        env: npm.env({...process.env, HOME: home, PARAX_ROOT: ROOT,
            PLAN_FILE: join(home, "selected-plan.md"),
            GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"}),
        stdout: "pipe", stderr: "pipe",
    });
    return {out: new TextDecoder().decode(p.stdout).trim(), code: p.exitCode ?? -1};
}

beforeEach(() => {
    npm = npmStub(FOREIGN_NPM_PACKAGE.description);
    home = mkdtempSync(join(tmpdir(), "parax-tasks-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-tasks-repo-"));
    writeFileSync(join(home, "selected-plan.md"), "# Selected plan\n");
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], {cwd: repo});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "seed"], {
        cwd: repo,
        env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
    });
});

afterEach(() => {
    npm.dispose();
    for (const d of [home, repo]) {
        rmSync(d, {recursive: true, force: true});
    }
});

/** 跑写端：按散文的说明代入一条任务的变量，落一份 tasks 文件。 */
function writeOneTask(
    over: Record<string, string> = {},
    producer = "skills/plan-eng-review/sections/review-sections.md",
): {out: string; code: number} {
    const v = {
        TASK_ID: "T1", PRIORITY: "P1", COMPONENT: "api",
        FILES_JSON: '["src/a.ts"]', TITLE: "add the thing",
        SOURCE_FINDING: "F1", VERIFY: "bun test", TASK_COUNT: "1", ...over,
    };
    const assign = Object.entries(v)
        .map(([k, val]) => `${k}=${k === "FILES_JSON" ? `'${val}'` : `'${val}'`}`).join("\n");
    const blk = extractBlock(producer, ': "${PLAN_FILE:?');
    // 散文说这段"每条任务重复一次 jq 调用"，输出要落进 $TASKS_FILE。
    return sh(`${assign}\n${blk}\n>> "$TASKS_FILE"\necho "___FILE=$TASKS_FILE"`);
}

/** 跑读端：autoplan 的汇总块，返回它算出的 AGG 与 OVERWRITE。 */
function runAggregation(): {agg: string; overwrite: string} {
    const blk = extractBlock("skills/autoplan/SKILL.md", "BRANCH_KEY=$(bun");
    const {out} = sh(`${blk}\necho "___OW=$OVERWRITE"\necho "___AGG<<<"\nprintf %s "$AGG"\necho\necho "___>>>"`);
    return {
        overwrite: /___OW=(\d*)/.exec(out)?.[1] ?? "",
        agg: /___AGG<<<\n([\s\S]*?)\n___>>>/.exec(out)?.[1] ?? "",
    };
}

describe("写端产出的记录，读端认得出来", () => {
    test("写一条 → 汇总里就有它，且允许覆写", () => {
        // 这是整条链的主路径。字段名对不上的话,读端会把它判成 MALFORMED,
        // 而分别测两端时永远发现不了 —— 各自用自己那套名字造数据。
        const w = writeOneTask();
        expect(w.code, `写端跑挂了:\n${w.out}`).toBe(0);
        const {agg, overwrite} = runAggregation();
        expect(agg, "写端写的记录读端不认").toContain("- [ ] **T1 (P1)** — api — add the thing");
        expect(agg).toContain("Files: src/a.ts");
        expect(agg).toContain("Verify: bun test");
        expect(overwrite).toBe("1");
    });

    test("plan-review generated writer flows through the same Autoplan reader", () => {
        const w = writeOneTask(
            {TITLE: "task from plan review"},
            "skills/plan-review/sections/review-sections.md",
        );
        expect(w.code, `plan-review writer failed:\n${w.out}`).toBe(0);
        const {agg, overwrite} = runAggregation();
        expect(agg).toContain("task from plan review");
        expect(agg).toContain("Surfaced by: plan-review");
        expect(overwrite).toBe("1");
    });

    test("读端要的每个字段，写端都写了", () => {
        // 读端判 MALFORMED 的四个字段:id / component / title / priority。
        // 写端漏掉任何一个,整批任务都会被拒绝覆写。
        writeOneTask();
        const file = readdirSync(join(home, ".parax", "projects"), {recursive: true})
            .map(String).find((f) => f.includes("tasks-"));
        expect(file, "写端没落下 tasks 文件").toBeDefined();
        const dir = join(home, ".parax", "projects");
        const full = readdirSync(dir).flatMap((s) =>
            readdirSync(join(dir, s)).filter((f) => f.startsWith("tasks-")).map((f) => join(dir, s, f)));
        const records = readFileSync(full[0]!, "utf8").trim().split("\n")
            .map((line) => JSON.parse(line) as Record<string, unknown>);
        const rec = records.find((record) => record.kind === "task");
        expect(rec, "writer did not emit a task record").toBeDefined();
        for (const f of ["kind", "source_id", "component", "title", "priority", "files", "verify",
            "source_finding", "phase", "plan", "run_id", "branch", "commit"]) {
            expect(rec!, `写端没写 ${f}`).toHaveProperty(f);
        }
    });

    test("分支字段用的是同一套清洗规则（否则读端筛不出本分支）", () => {
        // 写端写 parax-slug.ts branch 清洗后的键,读端也按同一个键筛。
        // 两边规则不同的话,自己写的任务自己读不到。
        const w = extractBlock("skills/plan-eng-review/sections/review-sections.md", ': "${PLAN_FILE:?');
        const r = extractBlock("skills/autoplan/SKILL.md", "BRANCH_KEY=$(bun");
        expect(w).toContain("parax-slug.ts branch");
        expect(r).toContain("parax-slug.ts branch");
    });

    test("commit 字段用的是当前 HEAD（读端按最近 5 个提交的窗口筛）", () => {
        writeOneTask();
        const {agg} = runAggregation();
        // 写端若写了别的 commit,读端的窗口筛会把它滤掉 —— 表现为"写了却没出现"。
        expect(agg, "写端的 commit 不在读端的窗口里").toContain("T1");
    });
});

describe("写端漏字段时，读端拒绝覆写（两端的判据对齐）", () => {
    for (const field of ["TASK_ID", "COMPONENT", "TITLE", "PRIORITY"]) {
        test(`写端把 ${field} 写成空 → 读端报 MALFORMED 并拒绝覆写`, () => {
            writeOneTask({[field]: ""});
            const {agg, overwrite} = runAggregation();
            expect(agg, `${field} 为空没被读端认出来`).toContain("MALFORMED");
            expect(overwrite, `${field} 为空时竟然允许覆写`).toBe("0");
        });
    }
});

describe("多条任务：写端重复调用，读端按优先级排", () => {
    test("三条不同优先级 → 汇总里 P1 在前", () => {
        // 三条必须落在**同一次运行**里。分三次调用会得到三个不同的 RUN_ID
        // （`$$` 是进程号），而读端只取每阶段最新的那批 —— 于是只剩最后一条。
        // 我第一版就是分三次写的，测出来 T2 根本不在输出里。
        // 那不是缺陷，正是读端"重跑覆盖旧的"在起作用；错的是造数据的方式。
        const blk = extractBlock("skills/plan-eng-review/sections/review-sections.md", ': "${PLAN_FILE:?');
        const begin = blk.indexOf("# PARAX_TASK_RECORD_BEGIN");
        const end = blk.indexOf("# PARAX_TASK_RECORD_END");
        expect(begin).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(begin);
        // 初始化和发布各跑一次，只有标记内的记录命令按任务重复。
        const head = blk.slice(0, begin);
        const body = blk.slice(begin + "# PARAX_TASK_RECORD_BEGIN".length, end);
        const tail = blk.slice(end + "# PARAX_TASK_RECORD_END".length);
        const script = ["TASK_COUNT=3", head,
            `TASK_ID=T3 PRIORITY=P3 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=last SOURCE_FINDING=F VERIFY=t`,
            body,
            `TASK_ID=T1 PRIORITY=P1 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=first SOURCE_FINDING=F VERIFY=t`,
            body,
            `TASK_ID=T2 PRIORITY=P2 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=middle SOURCE_FINDING=F VERIFY=t`,
            body,
            tail,
        ].join("\n");
        const w = sh(script);
        expect(w.code, `写端跑挂了:\n${w.out}`).toBe(0);
        const {agg} = runAggregation();
        expect(agg, "T1 不在汇总里").toContain("T1");
        expect(agg, "T2 不在汇总里").toContain("T2");
        expect(agg.indexOf("T1")).toBeLessThan(agg.indexOf("T2"));
        expect(agg.indexOf("T2")).toBeLessThan(agg.indexOf("T3"));
    });

    test("分两次运行 → 只留最新那批（读端的重跑覆盖，端到端确认）", () => {
        writeOneTask({TASK_ID: "OLD", TITLE: "old task"});
        writeOneTask({TASK_ID: "NEW", TITLE: "new task"});
        const {agg} = runAggregation();
        expect(agg).toContain("new task");
        expect(agg, "旧那批没被顶掉").not.toContain("old task");
    });

    test("同一次运行的多条共享一个 run_id（读端按 run_id 取最新那批）", () => {
        // run_id 由 date+$$ 生成。同一个 shell 里连写两条会得到不同的 $$? 不会 ——
        // 但跨调用会。读端按"每阶段最新 run_id"筛,所以这里只断同一条命令内一致。
        const blk = extractBlock("skills/plan-eng-review/sections/review-sections.md", ': "${PLAN_FILE:?');
        expect(blk).toMatch(/RUN_ID="\$\(date -u \+%Y%m%dT%H%M%SZ\)-\$\$"/);
    });
});

describe("npm 身份闸：生成的 bash 真跑得起来", () => {
    test("远端 description 不一致时跑出 MISMATCH", () => {
        const blk = extractBlock("skills/parax-upgrade/SKILL.md", "_WANT_NAME=$(bun");
        const {out} = sh(blk);
        expect(out).toBe("NPM_IDENTITY_MISMATCH");
        const packageName = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {name: string}).name;
        expect(npm.calls()).toContain(`view ${packageName} description`);
    });

    test("用 bun 取本地 package.json，不依赖 node", () => {
        const blk = extractBlock("skills/parax-upgrade/SKILL.md", "_WANT_NAME=$(bun");
        expect(blk).toContain("bun -e");
        expect(blk).not.toContain("node -p");
    });

    test("本地 package.json 取不到时也判 MISMATCH", () => {
        const blk = extractBlock("skills/parax-upgrade/SKILL.md", "_WANT_NAME=$(bun");
        const {out} = sh(`PARAX_ROOT=/nonexistent\n${blk}`);
        expect(out).toBe("NPM_IDENTITY_MISMATCH");
    });
});
