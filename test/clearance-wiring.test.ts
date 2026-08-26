/**
 * @fileoverview 业务接线：/review 落的账 → /ship 的准入判决，以及清单命中率的闭环。
 *
 * 这是流水线上最后一道闸：`/review` 审完写一条 `type:"review"` 记录
 * （`skills/review/SKILL.md` 的 ledger write），`/ship` 读它渲染
 * `VERDICT: CLEARED` 或 `NOT CLEARED`（`skills/ship/SKILL.md` 的 clearance 段）。
 * 两端字段口径不一致的后果不对称：判宽了，没审的代码被发出去；判严了，审过也发不了。
 *
 * ## 与上游的差异（上游是参考，不是标准）
 *
 * 上游 `ship/SKILL.md:951-954` 的判据是"7 天内有一条 clean"，另有全局开关
 * `skip_eng_review` 可整条跳过。parax 在此之上加严了两条、去掉了那个逃逸口：
 *
 * | 判据 | 上游 | parax |
 * |---|---|---|
 * | 时间窗 7 天 | 有 | 有 |
 * | `commit` 必须等于当前 HEAD | 无 | **有** |
 * | 单独模式（`plan:"none"`）不算通过 | 无 | **有** |
 * | 全局跳过开关 | 有 | **无** |
 *
 * 概念对译：上游那套"人 / 角色 / 视角 / 专家 / 审批大军"，在 parax 里是**清单**
 * （技术维度）。所以上游按角色累计的东西，这里按清单累计 —— 见文件末尾那一组。
 *
 * 真跑命令行的部分隔离 HOME：台账路径靠 `homedir()`（`lib/jsonl-store.ts:56`）。
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/** /ship 的准入判决那一段。判据必须锚在段内 —— 整份文件里 CLEARED 还出现在表头。 */
function clearanceBlock(): string {
    const text = read("skills/ship/SKILL.md");
    const from = text.indexOf("Judge from the raw records you parsed above");
    const to = text.indexOf("**Staleness detection:**", from);
    return text.slice(from, to);
}

describe("放行判据：三条必须同时成立", () => {
    const block = clearanceBlock();

    test("切到了判决段（判据没空转）", () => {
        expect(block.length).toBeGreaterThan(400);
    });

    test("CLEARED 三条：clean + 7 天内 + commit 等于当前 HEAD", () => {
        // 少任何一条都会放宽:只看 status 会让三周前的审查照样放行;
        // 不比 commit 会让"审过之后又提交的代码"混出去 —— 审的不是现在这份。
        expect(block).toMatch(/status: "clean"/);
        expect(block).toMatch(/within 7 days/);
        expect(block).toMatch(/`commit` matches the current HEAD/);
    });

    test("NOT CLEARED 要说清是哪一条不满足,不能只说不通过", () => {
        // 只打"不通过"会让人不知道该补审查、还是该重审、还是代码变了。
        expect(block).toMatch(/no `review` record for this plan/);
        expect(block).toMatch(/is `issues_found`/);
        expect(block).toMatch(/older than 7 days/);
        expect(block).toMatch(/`commit` is not the current HEAD/);
    });

    test("commit 不匹配那条要讲清理由,不是一句「不匹配」", () => {
        expect(block).toMatch(
            /A clean review of an older commit does not\s*clear the commits that followed it/,
        );
    });

    test("单独模式的审查永不放行（parax 比上游多的一条）", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/Standalone reviews grant no plan-scoped clearance/);
        expect(text).toMatch(/`plan: "none"`[\s\S]{0,120}never produces CLEARED/);
        // 全是单独记录时要明说原因,否则用户看到 NOT CLEARED 会以为没审过。
        expect(text).toMatch(/no plan-scoped review on this\s*branch/);
    });

    test("没有 clean 审查不是硬停,而是 ship 自己跑一遍预发布审查", () => {
        // 这是受控逃逸口:不许静默放行,但也不能把人锁死在门外。
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/No prior code review found — ship will run its own pre-landing review/);
    });
});

describe("陈旧检测：老记录没有 commit 字段时不许静默", () => {
    test("有 commit 的比对 HEAD 并数出差了几个提交", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/git rev-list --count <stored-commit>\.\.HEAD/);
        expect(text).toMatch(/may be stale — \{N\} commits since review/);
    });

    test("没有 commit 的老记录要显式说「无法判断陈旧」", () => {
        // 静默跳过的话,一条 2024 年的记录看起来和昨天的一样新。
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/has no commit tracking — consider re-running/);
    });

    test("全都对得上 HEAD 时不打噪音", () => {
        expect(read("skills/ship/SKILL.md")).toMatch(/matches the current HEAD, display no staleness notes/);
    });
});

describe("字段口径：review 写的,ship 读的,命令行输出的,三处对得上", () => {
    test("review 写的记录带 ship 需要的三个字段", () => {
        const text = read("skills/review/SKILL.md");
        const write = text.slice(text.indexOf('{"type":"review"'), text.indexOf('{"type":"review"') + 400);
        for (const f of ['"plan"', '"status"', '"commit"']) {
            expect(write, `review 落账没写 ${f} —— ship 的判据会落空`).toContain(f);
        }
        expect(write).toMatch(/"status":"clean\|issues_found"/);
    });

    test("命令行真的输出 ---HEAD--- 尾巴（ship 的比对基准）", () => {
        // 不输出的话,ship 就没有"当前 HEAD"可比,commit 那条判据整条失效。
        // 这里不只查源码,下面还真跑一次。
        expect(read("bin/parax-review-log.ts")).toContain('"\\n---HEAD---\\n"');
    });
});

describe("真跑：台账写读一圈,尾巴与字段都在", () => {
    let HOME = "";
    beforeAll(() => {
        HOME = mkdtempSync(join(tmpdir(), "parax-clearance-"));
    });
    afterAll(() => {
        rmSync(HOME, {recursive: true, force: true});
    });

    const run = (args: string[], stdin?: string): string => {
        const p = Bun.spawnSync(["bun", ...args], {
            cwd: ROOT,
            stdin: stdin === undefined ? undefined : Buffer.from(stdin),
            env: {...process.env, HOME},
            stdout: "pipe",
            stderr: "pipe",
        });
        return new TextDecoder().decode(p.stdout) + new TextDecoder().decode(p.stderr);
    };

    test("写一条 review 记录,读回来带 ---HEAD--- 与全部字段", () => {
        const rec = {
            type: "review", plan: "none", ts: "2026-07-30T00:00:00Z",
            status: "clean", commit: "abc1234",
            checklists: {security: {dispatched: true, findings: 0}},
        };
        run(["bin/parax-review-log.ts", "write"], JSON.stringify(rec));
        const out = run(["bin/parax-review-log.ts", "read"]);
        expect(out).toContain("---HEAD---");
        for (const f of ["plan", "status", "commit", "checklists"]) {
            expect(out, `读回来丢了 ${f}`).toContain(f);
        }
    });

    test("清单命中率闭环:review 写的 checklists 被 stats 累出来", () => {
        // 上游按角色累计,parax 按**清单**累计 —— 这是概念对译后的同一机制。
        const out = run(["bin/parax-checklist-stats.ts"]);
        expect(out).toMatch(/CHECKLIST_STATS: \d+ reviews analyzed/);
        expect(out).toMatch(/security: \d+\/\d+ dispatched/);
    });
});

describe("清单命中率的闭环：写端、统计端、用端三处口径一致", () => {
    test("统计来源就是 review 落账的 checklists 对象,没有第二份数据", () => {
        const src = read("bin/parax-checklist-stats.ts");
        expect(src).toContain("const checklists = (raw as {checklists?: unknown}).checklists;");
        expect(src).not.toMatch(/writeFileSync|appendFileSync|appendJsonl/);
    });

    test("review 拿统计做自适应闸,判据是 0 命中 + 10 次以上", () => {
        const text = read("skills/review/SKILL.md");
        expect(text).toContain("bin/parax-checklist-stats.ts");
        // 产物里标签是反引号包着的:`[GATE_CANDIDATE]` (0 findings ...) —— 判据要容那个反引号。
        expect(text).toMatch(/\[GATE_CANDIDATE\]\\?`? \(0 findings in 10\+ dispatches\)/);
    });

    test("跨分支统计,不只看本分支", () => {
        // 单个分支永远攒不够派发次数,只看本分支的话这道闸永不触发。
        expect(read("skills/review/SKILL.md")).toMatch(
            /all branches,\s*not just this one/,
        );
    });

    test("保险类清单永不被淘汰", () => {
        // 安全与数据迁移是保险:平时不出声不等于不需要。产物原话是
        // "[NEVER_GATE] → always dispatch regardless of hit rate. Security and
        //  data-migration are insurance checklists — they run even when silent."
        const text = read("skills/review/SKILL.md");
        expect(text).toMatch(/\[NEVER_GATE\]\\?`? → always dispatch regardless of hit rate/);
        expect(text).toMatch(/insurance checklists — they run even when silent/);
    });
});
