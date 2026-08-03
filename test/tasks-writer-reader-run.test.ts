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
 * `parax-upgrade` 的 npm 身份闸也在这里跑一次:它是本轮新加的,只在散文里断言过措辞,
 * 没证明过那段 bash 真跑得起来。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {npmStub, REAL_NPM_PARAX, type NpmStub} from "./helpers/npm-stub.ts";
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
let repo = "";
let npm: NpmStub;

function sh(script: string): {out: string; code: number} {
    const p = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        // **npm 走桩,不连 registry。** 下面那组身份闸用例会跑含 `npm view` 的散文 bash;
        // 真去连的话单次就要 2-200 秒(实测),而用例超时是 5 秒 —— 网一慢整片红,
        // 2026-08-03 就这样把 pre-push 堵死过。桩的回答用真 registry 上的实际值。
        env: npm.env({...process.env, HOME: home, CLAUDE_PLUGIN_ROOT: ROOT,
            GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"}),
        stdout: "pipe", stderr: "pipe",
    });
    return {out: new TextDecoder().decode(p.stdout).trim(), code: p.exitCode ?? -1};
}

beforeEach(() => {
    // npm 上那个 `parax` 是**别人的包**,描述是 "> parallel exec";本项目从没发布到
    // npm。身份闸要认出这一点并判 MISMATCH —— 桩就照真 registry 的实际回答给。
    npm = npmStub(REAL_NPM_PARAX.description);
    home = mkdtempSync(join(tmpdir(), "parax-tasks-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-tasks-repo-"));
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
function writeOneTask(over: Record<string, string> = {}): {out: string; code: number} {
    const v = {
        TASK_ID: "T1", PRIORITY: "P1", COMPONENT: "api",
        FILES_JSON: '["src/a.ts"]', TITLE: "add the thing",
        SOURCE_FINDING: "F1", VERIFY: "bun test", ...over,
    };
    const assign = Object.entries(v)
        .map(([k, val]) => `${k}=${k === "FILES_JSON" ? `'${val}'` : `'${val}'`}`).join("\n");
    const blk = extractBlock("skills/plan-eng-review/sections/review-sections.md", 'RUN_ID="$(date -u');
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
        const rec = JSON.parse(readFileSync(full[0]!, "utf8").trim()) as Record<string, unknown>;
        for (const f of ["id", "component", "title", "priority", "files", "verify",
            "source_finding", "phase", "run_id", "branch", "commit"]) {
            expect(rec, `写端没写 ${f}`).toHaveProperty(f);
        }
    });

    test("分支字段用的是同一套清洗规则（否则读端筛不出本分支）", () => {
        // 写端写 parax-slug.ts branch 清洗后的键,读端也按同一个键筛。
        // 两边规则不同的话,自己写的任务自己读不到。
        const w = extractBlock("skills/plan-eng-review/sections/review-sections.md", 'RUN_ID="$(date -u');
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
        const blk = extractBlock("skills/plan-eng-review/sections/review-sections.md", 'RUN_ID="$(date -u');
        const one = (id: string, pri: string, title: string): string =>
            `TASK_ID='${id}' PRIORITY='${pri}' COMPONENT='api' FILES_JSON='["a.ts"]' ` +
            `TITLE='${title}' SOURCE_FINDING='F' VERIFY='t' ` +
            blk.split("\n").filter((l) => l.startsWith("jq ") || l.startsWith("  ")).join("\n");
        // 头部（RUN_ID/COMMIT/BRANCH/SLUG/TASKS_FILE）只跑一次，三条共享。
        const head = blk.split("\n").slice(0, blk.split("\n").findIndex((l) => l.startsWith("jq "))).join("\n");
        const body = blk.split("\n").slice(blk.split("\n").findIndex((l) => l.startsWith("jq "))).join("\n");
        const script = [head,
            `TASK_ID=T3 PRIORITY=P3 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=last SOURCE_FINDING=F VERIFY=t`,
            `${body} >> "$TASKS_FILE"`,
            `TASK_ID=T1 PRIORITY=P1 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=first SOURCE_FINDING=F VERIFY=t`,
            `${body} >> "$TASKS_FILE"`,
            `TASK_ID=T2 PRIORITY=P2 COMPONENT=api FILES_JSON='["a.ts"]' TITLE=middle SOURCE_FINDING=F VERIFY=t`,
            `${body} >> "$TASKS_FILE"`,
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
        writeOneTask({TASK_ID: "OLD"});
        writeOneTask({TASK_ID: "NEW"});
        const {agg} = runAggregation();
        expect(agg).toContain("NEW");
        expect(agg, "旧那批没被顶掉").not.toContain("OLD");
    });

    test("同一次运行的多条共享一个 run_id（读端按 run_id 取最新那批）", () => {
        // run_id 由 date+$$ 生成。同一个 shell 里连写两条会得到不同的 $$? 不会 ——
        // 但跨调用会。读端按"每阶段最新 run_id"筛,所以这里只断同一条命令内一致。
        const blk = extractBlock("skills/plan-eng-review/sections/review-sections.md", 'RUN_ID="$(date -u');
        expect(blk).toMatch(/RUN_ID="\$\(date -u \+%Y%m%dT%H%M%SZ\)-\$\$"/);
    });
});

describe("npm 身份闸：本轮新加的那段 bash 真跑得起来", () => {
    test("跑出 MISMATCH（npm 上那个 parax 不是本项目）", () => {
        const blk = extractBlock("skills/parax-upgrade/SKILL.md", "# bun, not node");
        const {out} = sh(blk);
        expect(out).toBe("NPM_IDENTITY_MISMATCH");
        // 桩若对任何参数都吐同一个值,上面那条证明不了 bash 真去问了 npm ——
        // 换成查别的包、别的字段,照样 MISMATCH。所以要看它到底问了什么。
        expect(npm.calls().join("\n"), "那段 bash 没真的执行 npm view parax description")
            .toContain("view parax description");
    });

    test("用 bun 取本地 description，不依赖 node", () => {
        // 这插件全靠 bun,装它的人未必有 node。node 缺失时 _WANT 会是空 →
        // 永远 MISMATCH:fail-closed 是对的,但理由错了,提示会去怪 npm 名字。
        const blk = extractBlock("skills/parax-upgrade/SKILL.md", "# bun, not node");
        expect(blk).toContain("bun -e");
        expect(blk, "又退回 node 了").not.toContain("node -p");
    });

    test("本地 description 取不到时也判 MISMATCH（fail-closed）", () => {
        const blk = extractBlock("skills/parax-upgrade/SKILL.md", "# bun, not node");
        const {out} = sh(`CLAUDE_PLUGIN_ROOT=/nonexistent\n${blk}`);
        expect(out, "取不到本地描述时竟然放行").toBe("NPM_IDENTITY_MISMATCH");
    });
});
