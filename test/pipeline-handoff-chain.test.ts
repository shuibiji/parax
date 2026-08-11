/**
 * @fileoverview 主流水线各阶段的**交接**：上一段写出来的，下一段找不找得到、找不找得对。
 *
 * ## 为什么单独立一份
 *
 * 主线既可由 `autoplan` 编排两次计划评审，也可由用户依次单独运行
 * `plan-review → plan-eng-review`。它们之间不靠函数调用，全靠文件交接：计划文件、
 * 用例文件、账本记录，落在 `~/.parax/projects/<slug>/`。所以链路的判据就是：
 * **按上一段的真实写法造出产物，跑下一段真正用来找它的命令与门禁契约**。
 *
 * 不需要起付费代理 —— 交接靠的是文件名和定位逻辑，两者都能在临时仓库里当场跑。
 *
 * ## 隔离
 *
 * `bin/parax-slug.ts` 的数据根靠 `homedir()`，不隔离会写坏操作者真实的 `~/.parax/`
 * （旧账里犯过一次，且无法恢复）。所以每条用例都用临时 HOME + 临时 git 仓库。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const LOCATE = join(ROOT, "bin", "parax-plan-locate.ts");
const SLUG_BIN = join(ROOT, "bin", "parax-slug.ts");

let home = "";
let repo = UNINITIALIZED_DIR;
let projectDir = "";
let slug = "";

/** 在临时仓库里跑 git。 */
function git(...args: string[]): void {
    const r = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        env: {...process.env, HOME: home, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
    });
    if (r.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} 失败: ${new TextDecoder().decode(r.stderr)}`);
    }
}

/** 跑一段 bash（HOME 隔离、cwd 在临时仓库）。 */
function sh(script: string): string {
    const r = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        env: {...process.env, HOME: home},
        stdout: "pipe", stderr: "pipe",
    });
    return new TextDecoder().decode(r.stdout).trim();
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-chain-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-chain-repo-"));
    git("init", "-q", "-b", "b");
    git("commit", "-q", "--allow-empty", "-m", "init");
    slug = new TextDecoder().decode(
        Bun.spawnSync([process.execPath, SLUG_BIN, repo], {env: {...process.env, HOME: home}}).stdout,
    ).trim();
    expect(slug.length, "slug 算不出来 —— 后面全部无效").toBeGreaterThan(0);
    projectDir = join(home, ".parax", "projects", slug);
    mkdirSync(projectDir, {recursive: true});
});

afterEach(() => {
    for (const d of [home, repo]) { rmSync(d, {recursive: true, force: true}); }
});

/** 账本命令。写走 stdin，读走 stdout。 */
const LOG_BIN = join(ROOT, "bin", "parax-review-log.ts");

/** 往账本写一条记录，返回命令的退出码。 */
function writeLedger(record: unknown): number {
    const r = Bun.spawnSync([process.execPath, LOG_BIN, "write"], {
        cwd: repo,
        env: {...process.env, HOME: home},
        stdin: new TextEncoder().encode(JSON.stringify(record)),
        stdout: "pipe", stderr: "pipe",
    });
    return r.exitCode ?? -1;
}

/** `/implement` 与 `/ship` 真正跑的读命令。 */
function readLedger(): string {
    const r = Bun.spawnSync([process.execPath, LOG_BIN, "read"], {
        cwd: repo,
        env: {...process.env, HOME: home},
        stdout: "pipe", stderr: "pipe",
    });
    return new TextDecoder().decode(r.stdout);
}

/** 只取 read 输出里的 JSON 数组；HEAD 在分隔线后，另由需要它的用例断言。 */
function ledgerRecords(): Array<Record<string, unknown>> {
    const body = readLedger().split("---HEAD---")[0]?.trim() ?? "";
    const parsed: unknown = JSON.parse(body);
    if (!Array.isArray(parsed)) {
        throw new Error(`台账 read 的正文不是数组: ${body.slice(0, 200)}`);
    }
    return parsed as Array<Record<string, unknown>>;
}

describe("★ 整条链：一次造齐三样产物，各阶段用真命令去取", () => {
    /**
     * 六个阶段之间不靠函数调用，全靠文件交接：计划文件、用例文件、账本。
     * 这一组按上游阶段的写法**真造出**这三样，再跑下游阶段**真正用来读它们的命令**。
     * 不需要付费代理 —— 交接靠的是文件名和读取逻辑，两者都能在临时仓库里跑。
     *
     * 手跑一次只证明今天是好的；固化成用例才拦得住以后有人改坏交接。
     */
    /**
     * 文件名**从技能散文里抽**，不在测试里手抄。
     *
     * 手抄一份等于自证：`/plan-case` 改了输出名而 `/implement` 没跟着改，测试照样绿。
     * 抽的是产出方那一行 shell 赋值，抽不到就抛 —— 那说明构造式变了，这份测试要重写。
     */
    function nameTemplate(file: string, varName: string): string {
        const t = readFileSync(join(ROOT, file), "utf8");
        const m = new RegExp(`^\\s*${varName}=(?:"([^"\\n]+)"|([^\\s"\\n]+))`, "m").exec(t);
        if (!m) { throw new Error(`${file} 里抽不到 ${varName}= 那一行 —— 命名构造式变了`); }
        return (m[1] ?? m[2])!;
    }

    /**
     * 把散文里的 shell 变量替换成实值。两种写法都认：`${VAR}` 与裸 `$VAR`
     * （`/implement` 的 CASE= 用的就是 `$HOME/.parax/projects/$SLUG/…`）。
     * 剩下任何没解析掉的 `$` 就抛 —— 静默留着会造出一个假路径，测试变成自证。
     */
    function expand(tpl: string, vars: Record<string, string>): string {
        let out = tpl;
        for (const [k, v] of Object.entries(vars)) {
            out = out.split(`\${${k}}`).join(v);
            out = out.replace(new RegExp(`\\$${k}(?![A-Za-z0-9_])`, "g"), v);
        }
        if (out.includes("$")) { throw new Error(`构造式里还有没解析的变量: ${out}`); }
        return out;
    }

    interface SeededPlan {
        plan: string;
        planId: string;
        branchSafe: string;
        sha: string;
    }

    /** 阶段 1 `/plan` 建档；手动评审链要在用例文件产生前插入两次独立评审。 */
    function seedPlan(branch: string): SeededPlan {
        git("checkout", "-q", "-B", branch);
        const branchSafe = new TextDecoder().decode(
            Bun.spawnSync([process.execPath, SLUG_BIN, "branch", branch],
                {env: {...process.env, HOME: home}}).stdout,
        ).trim();
        expect(branchSafe.length, `${branch}: branch_safe 算不出来`).toBeGreaterThan(0);

        const planId = expand(nameTemplate("skills/plan/sections/plan-writing.md", "plan_id"),
            {user_safe: "wujq", branch_safe: branchSafe, ts: "20260804-100000"});
        const plan = join(projectDir, `${planId}.md`);
        writeFileSync(plan, "# 计划\n");
        return {plan, planId, branchSafe, sha: sh("git rev-parse HEAD")};
    }

    /** 阶段 3 `/plan-case` 建用例；路径取自下游 `/implement` 的真实读取式。 */
    function seedCase(branchSafe: string): string {
        const caseTpl = nameTemplate("skills/implement/SKILL.md", "CASE");
        const caseFile = expand(caseTpl, {HOME: home, SLUG: slug, branch_safe: branchSafe});
        writeFileSync(caseFile, "### S1 登录\n");
        expect(caseFile.startsWith(projectDir),
            `/implement 找用例的路径不在项目目录里: ${caseFile}`).toBe(true);
        return caseFile;
    }

    /** 阶段 5 `/review` 写最终评审，供阶段 6 `/ship` 读取。 */
    function seedFinalReview(planId: string, sha: string): void {
        expect(writeLedger({
            type: "review", status: "clean", commit: sha, via: "review",
            plan: `${planId}.md`, ts: new Date().toISOString(),
            cases: [{id: "S1", implemented: true, asserted: true}],
        }), "账本写入失败").toBe(0);
    }

    /** 造齐原来的 autoplan 路径产物，返回各自路径。 */
    function seedPipeline(branch: string): {plan: string; caseFile: string; sha: string} {
        const seeded = seedPlan(branch);
        const caseFile = seedCase(seeded.branchSafe);
        seedFinalReview(seeded.planId, seeded.sha);
        return {plan: seeded.plan, caseFile, sha: seeded.sha};
    }

    /**
     * 从两个独立 skill 的最终产物里抽它们各自的真实写入模板，再代入本轮事实。
     * 不在测试里手抄字段：任一 skill 单方面改了写法，这里都会当场暴露。
     */
    function standaloneReviewRecord(
        skill: "plan-review" | "plan-eng-review",
        planName: string,
        ts: string,
        shortSha: string,
    ): Record<string, unknown> {
        const rel = `skills/${skill}/sections/review-sections.md`;
        const line = readFileSync(join(ROOT, rel), "utf8").split("\n")
            .find((candidate) => candidate.includes(`"type":"${skill}"`) &&
                candidate.includes("parax-review-log.ts write"));
        if (!line) { throw new Error(`${rel} 里找不到 ${skill} 的独立台账写入命令`); }
        const payload = /echo\s+'(\{.*\})'\s*\|/.exec(line)?.[1];
        if (!payload) { throw new Error(`${rel} 的台账命令抽不到 JSON payload`); }
        const rendered = payload
            .replaceAll("<basename>", planName)
            .replaceAll("<ISO-8601>", ts)
            .replaceAll("<clean|issues_found>", "clean")
            .replaceAll("<short-sha>", shortSha)
            .replace(/:N(?=[,}])/g, ":0");
        if (/<[^>]+>|:N(?=[,}])/.test(rendered)) {
            throw new Error(`${rel} 的台账模板还有未代入占位符: ${rendered}`);
        }
        return JSON.parse(rendered) as Record<string, unknown>;
    }

    /** `/implement` 对手动两阶段评审真正依赖的交接条件。 */
    function manualReviewHandoffProblems(
        records: readonly Record<string, unknown>[],
        planName: string,
        currentShortSha: string,
        now: number,
    ): string[] {
        const reviewTypes = new Set(["plan-review", "plan-eng-review"]);
        const rows = records.filter((row) => reviewTypes.has(String(row["type"] ?? "")));
        const problems: string[] = [];
        if (rows.length !== 2) { problems.push(`计划评审记录应为 2 条，实际 ${rows.length} 条`); }
        if (rows.map((row) => row["type"]).join(" → ") !== "plan-review → plan-eng-review") {
            problems.push("两次独立评审的追加顺序不是 plan-review → plan-eng-review");
        }
        for (const row of rows) {
            const type = String(row["type"] ?? "未知类型");
            if (row["plan"] !== planName) { problems.push(`${type} 没有归到同一计划`); }
            if (Object.hasOwn(row, "via")) { problems.push(`${type} 带了 via，不再是独立运行记录`); }
            if (row["status"] !== "clean") { problems.push(`${type} 不是 clean`); }
            const ts = Date.parse(String(row["ts"] ?? ""));
            if (!Number.isFinite(ts) || ts > now || now - ts > 7 * 24 * 60 * 60 * 1000) {
                problems.push(`${type} 不在最近 7 天内`);
            }
        }
        const [planReview, engReview] = rows;
        if (planReview && engReview &&
            Date.parse(String(planReview["ts"] ?? "")) > Date.parse(String(engReview["ts"] ?? ""))) {
            problems.push("plan-eng-review 的时间早于 plan-review");
        }
        if (engReview?.["commit"] !== currentShortSha) {
            problems.push("plan-eng-review 不是针对当前 HEAD");
        }
        return problems;
    }

    test("★ 用例文件名：产出方与读取方说的是同一个", () => {
        // 上面几条只从**读取方** `/implement` 的 `CASE=` 抽路径，所以产出方
        // `/plan-case` 单方面改名（它没有可执行的落盘行，文件名只写在散文里）
        // 一条都不会红 —— 实测确认过这个漏网。这一条把两边钉在一起。
        const caseTpl = nameTemplate("skills/implement/SKILL.md", "CASE");
        const basename = caseTpl.split("/").pop()!;
        expect(basename, "读取方的用例文件名构造式变了 —— 这条要跟着重写")
            .toBe("${branch_safe}-plan-case.md");
        // 产出方那句权威描述（`/plan-case` 的「The case file is keyed to…」）必须用同一个名字。
        const producer = readFileSync(join(ROOT, "skills/plan-case/SKILL.md"), "utf8");
        // 反引号前允许一个字面反斜杠：产物里这一句渲染成了 `` \`{branch_safe}-…\` ``
        // —— 模板的转义没被消掉，字面反斜杠进了给模型读的文档。那是另一个毛病，
        // 已在提交信息里点名；这里只求匹配得上真实文本。
        const m = /The case file is keyed to the current branch: \\?`([^`\\]+)\\?`/.exec(producer);
        expect(m, "/plan-case 里找不到那句权威的文件名描述 —— 散文改写了，这条要重写")
            .not.toBeNull();
        // 两边的分支变量写法不同（产出方 `{branch_safe}`、读取方 `${branch_safe}`），
        // 归一后比**文件名剩下的那部分**。
        const norm = (s: string): string => s.replace(/\$?\{branch_safe\}/, "<B>");
        expect(norm(m![1]!),
            "/plan-case 说的用例文件名与 /implement 去找的对不上 —— " +
            "产出方改了名而读取方没跟着改，实现阶段会当作「没有用例文件」静默跳过验收")
            .toBe(norm(basename));
    });

    test("★ 不跑 autoplan：两次独立计划评审依次落账，implement 与后续阶段接得上", () => {
        const seeded = seedPlan("feat-manual-reviews");
        const planName = basename(seeded.plan);
        const now = Date.now();
        const shortSha = sh("git rev-parse --short HEAD");

        expect(sh(`bun ${LOCATE}`), "手动评审前没用生产 locator 找到计划")
            .toContain(`PLAN: ${seeded.plan}`);
        const planReview = standaloneReviewRecord(
            "plan-review", planName, new Date(now - 120_000).toISOString(), shortSha,
        );
        const engReview = standaloneReviewRecord(
            "plan-eng-review", planName, new Date(now - 60_000).toISOString(), shortSha,
        );
        expect(writeLedger(planReview), "独立 plan-review 记录写不进生产台账").toBe(0);
        expect(writeLedger(engReview), "独立 plan-eng-review 记录写不进生产台账").toBe(0);

        const atImplementGate = ledgerRecords();
        expect(manualReviewHandoffProblems(atImplementGate, planName, shortSha, now),
            "两个独立 skill 的产物不能满足 implement 前的手动评审交接")
            .toEqual([]);
        expect(atImplementGate.map((row) => row["type"]), "台账追加顺序丢了")
            .toEqual(["plan-review", "plan-eng-review"]);
        expect(atImplementGate.every((row) => !Object.hasOwn(row, "via")),
            "独立运行记录不该伪装成 autoplan 来源").toBe(true);

        // 消费方也必须接受这种形状。只守写方不够：implement 若单方面新增
        // `via:"autoplan"` 要求，生产 ledger 往返仍会全绿，手动链却必断。
        const implement = readFileSync(join(ROOT, "skills/implement/SKILL.md"), "utf8");
        const readinessStart = implement.indexOf("2. **Review readiness + findings**");
        const readinessEnd = implement.indexOf("3. **The case file", readinessStart);
        expect(readinessStart, "implement 里找不到评审准备检查，下面判据已失去对象").toBeGreaterThan(0);
        expect(readinessEnd, "implement 评审准备检查的结束锚点变了，下面判据要重写")
            .toBeGreaterThan(readinessStart);
        const readiness = implement.slice(readinessStart, readinessEnd);
        expect(readiness, "implement 评审准备检查偷偷只接受 autoplan 来源，手动评审链会被拒绝")
            .not.toMatch(/via[^\n]{0,100}autoplan|autoplan[^\n]{0,100}via/i);

        // plan-case 在两次手动评审之后产出，implement 仍按同一个分支键取得到。
        const caseFile = seedCase(seeded.branchSafe);
        expect(sh(`ls ${caseFile} 2>/dev/null`), "手动评审后 implement 找不到 plan-case 产物")
            .toBe(caseFile);

        // 模拟 implement 完成后产生新提交；review 应针对新 HEAD 落账，ship 再读它。
        git("commit", "-q", "--allow-empty", "-m", "implement reviewed plan");
        const implementedSha = sh("git rev-parse HEAD");
        seedFinalReview(seeded.planId, implementedSha);
        const atShip = readLedger();
        expect(atShip, "后续 review 记录没有接在两次手动计划评审后面")
            .toContain('"type":"review"');
        expect(atShip, "ship 读不到 review 针对的当前 HEAD")
            .toContain(`---HEAD---\n${implementedSha.slice(0, 7)}`);
    });

    test("★ 手动评审交接判据逐项会咬，不是永远返回绿", () => {
        const now = Date.parse("2026-08-07T12:00:00.000Z");
        const planName = "wujq-feat-plan-20260807-100000.md";
        const sha = "abc1234";
        const good = [
            {type: "plan-review", plan: planName, ts: "2026-08-07T11:58:00.000Z",
                status: "clean", unresolved: 0, issues_found: 0, commit: sha},
            {type: "plan-eng-review", plan: planName, ts: "2026-08-07T11:59:00.000Z",
                status: "clean", unresolved: 0, critical_gaps: 0, issues_found: 0, commit: sha},
        ];
        expect(manualReviewHandoffProblems(good, planName, sha, now)).toEqual([]);

        const probes: Array<{name: string; rows: Array<Record<string, unknown>>; marker: string}> = [
            {name: "少了 plan-review", rows: [good[1]!], marker: "应为 2 条"},
            {name: "顺序反了", rows: [good[1]!, good[0]!], marker: "追加顺序"},
            {name: "评了别的计划", rows: [good[0]!, {...good[1]!, plan: "other.md"}], marker: "同一计划"},
            {name: "伪装成 autoplan", rows: [good[0]!, {...good[1]!, via: "autoplan"}], marker: "不再是独立运行"},
            {name: "评审过期", rows: [{...good[0]!, ts: "2026-07-01T00:00:00.000Z"}, good[1]!], marker: "最近 7 天"},
            {name: "工程评审不是 clean", rows: [good[0]!, {...good[1]!, status: "issues_found"}], marker: "不是 clean"},
            {name: "工程评审早于方向评审", rows: [good[0]!, {...good[1]!, ts: "2026-08-07T11:57:00.000Z"}], marker: "时间早于"},
            {name: "工程评审对应旧提交", rows: [good[0]!, {...good[1]!, commit: "old0000"}], marker: "当前 HEAD"},
        ];
        for (const probe of probes) {
            expect(manualReviewHandoffProblems(probe.rows, planName, sha, now).join("\n"),
                `${probe.name} 没让判据失败`).toContain(probe.marker);
        }
    });

    test("★ 普通分支名：计划、用例、账本三样都取得到", () => {
        const {plan, caseFile, sha} = seedPipeline("feat-login");
        // 阶段 2/4/5 找计划走同一个定位命令
        expect(sh(`bun ${LOCATE}`), "定位命令没找到本分支的计划").toContain(`PLAN: ${plan}`);
        // 阶段 4 /implement 按 {branch_safe}-plan-case.md 找用例
        expect(sh(`ls ${caseFile} 2>/dev/null`), "用例文件按写端的命名找不到").toBe(caseFile);
        // 阶段 6 /ship 读账本
        const out = readLedger();
        expect(out, "账本里没有 /review 写进去的记录").toContain('"status":"clean"');
        expect(out, "cases 字段没往返回来 —— 放行判定要靠它").toContain('"implemented":true');
        expect(out, "读命令没给出当前 HEAD —— /ship 无法判断评审是否过期")
            .toContain(`---HEAD---\n${sha.slice(0, 7)}`);
    });

    test("★ 分支名带斜杠（feat/login）：三处清洗成同一个键，链不断", () => {
        // 写端与读端各自清洗分支名。规则一旦漂开，写进 A 文件、读的是 B 文件，
        // 表现为"计划凭空消失"，而没有任何一步报错。
        const {plan, caseFile} = seedPipeline("feat/login");
        expect(plan, "计划文件名里的斜杠没被清洗").toContain("feat-login-plan-");
        expect(caseFile, "用例文件名里的斜杠没被清洗").toContain("feat-login-plan-case.md");
        expect(sh(`bun ${LOCATE}`), "带斜杠的分支下，定位命令找不到自己的计划")
            .toContain(`PLAN: ${plan}`);
        expect(readLedger(), "带斜杠的分支下账本读不回来").toContain('"status":"clean"');
        // 账本文件也必须落在同一个键上，否则 /ship 读的是另一个文件。
        expect(sh(`ls ${projectDir}`), "账本文件名的分支键与计划/用例对不上")
            .toContain("feat-login-reviews.jsonl");
    });

    test("★ 评审之后又提交了代码：/ship 必须能看出来", () => {
        const {sha} = seedPipeline("feat-x");
        git("commit", "-q", "--allow-empty", "-m", "landed after review");
        const now = sh("git rev-parse HEAD");
        expect(now, "新提交没生效，这条用例失去意义").not.toBe(sha);
        const out = readLedger();
        // 命令必须把两个值都给出来：记录里的 commit 是旧的，HEAD 是新的。
        expect(out, "账本记录里的 commit 变了 —— 那是评审当时的那个").toContain(sha);
        expect(out, "读命令没给出当前 HEAD，/ship 就没法比对")
            .toContain(`---HEAD---\n${now.slice(0, 7)}`);
        // 散文这一侧：commit 不等于 HEAD 必须判成不放行。
        const ship = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        expect(ship, "/ship 没写「commit 与 HEAD 不一致就不放行」—— " +
            "评审后落的代码会被当成已审过")
            .toMatch(/`commit` is not the current HEAD[\s\S]{0,200}does not\s+clear/);
    });
});

describe("★ 计划交接：别的分支的计划不许被当成本分支的", () => {
    /**
     * 计划文件名是 `{user}-{branch_safe}-plan-{日期}-{时间}.md`，用户名和分支键之间
     * 没有不可混淆的分隔符。站在分支 `b` 上，`*-b-plan-*.md` 会把分支 `a-b` 的计划
     * 一起捞进来（`bin/parax-plan-locate.ts:6-14` 把这个歧义写得很清楚）。
     *
     * 这不是理论问题：`/review` 是发布前最后一道，拿错计划就等于**用另一个分支的
     * 验收标准审这个分支的代码**，而且一声不吭。
     */
    function makeSiblingPlan(): string {
        git("branch", "a-b");
        const p = join(projectDir, "wujq-a-b-plan-20260804-120000.md");
        writeFileSync(p, "# a-b 分支的计划\n");
        return p;
    }

    test("★ 裸 glob 确实会捞到兄弟分支的计划（这是被守卫的那个事实）", () => {
        const sibling = makeSiblingPlan();
        const got = sh(`ls -t ${projectDir}/*-b-plan-*.md 2>/dev/null | head -1`);
        expect(got, "如果这条不再成立，说明命名规则变了，下面几条要重写").toBe(sibling);
    });

    test("★ 定位命令认得出歧义，并且拒绝替人挑", () => {
        makeSiblingPlan();
        const out = sh(`bun ${LOCATE} --dir ${projectDir} --branch b`);
        expect(out, "定位命令把兄弟分支的计划当成了本分支的").toContain("AMBIGUOUS:");
        expect(out, "没说清跟谁撞了 —— 人无法判断").toContain("a-b");
        expect(out, "歧义的东西不许出现在 PLAN: 里").not.toContain("PLAN:");
    });

    test("★ 本分支自己的计划要能被认出来", () => {
        // 反向对照：没有歧义时必须正常返回，否则上一条的「拒绝」就成了「什么都找不到」。
        const mine = join(projectDir, "wujq-b-plan-20260804-130000.md");
        writeFileSync(mine, "# b 分支的计划\n");
        const out = sh(`bun ${LOCATE} --dir ${projectDir} --branch b`);
        expect(out, "本分支的计划没被认出来").toContain(`PLAN: ${mine}`);
        expect(out).not.toContain("AMBIGUOUS:");
    });

    test("★ /review 的计划发现必须走定位命令，不许用 ls | head -1", () => {
        // 上面三条证明了歧义真实存在、且定位命令能挡住它。
        // 这一条守的是 **/review 真的用了它** —— 它是发布前最后一道。
        //
        // **不能只查「全文里有没有这个串」**：那段 bash 的注释里就写着
        // `parax-plan-locate.ts`（在解释为什么不能用 glob），所以有人把可执行那行
        // 换回裸 glob、注释原样留着，整文件仍然含这个串 —— 判据当场失效。
        // 所以钉的是**非注释的那一行命令**，外加禁掉旧写法。
        // **模板和产物都要查。** 只查产物的话，改了模板不重建就抓不到；
        // 只查模板的话，产物漂了也抓不到。两份都必须自己成立。
        for (const rel of ["skills/review/SKILL.md.tmpl", "skills/review/SKILL.md"]) {
            const t = readFileSync(join(ROOT, rel), "utf8");

            // **锚到「找计划」那一段 bash 块本身**，不是全文。命令被挪进别的代码块、
            // 或写成普通散文，都不该算数 —— 只有那一步真去调它才算。
            const step = t.indexOf("Locate the plan");
            expect(step, `${rel}: 找不到「Locate the plan」那一步 —— 小节改名了，这条要重写`)
                .toBeGreaterThan(0);
            const open = t.indexOf("```bash", step);
            const close = t.indexOf("```", open + 7);
            expect(open, `${rel}: 那一步后面没有 bash 块`).toBeGreaterThan(step);
            const fence = t.slice(open + 7, close);

            const runnable = fence.split("\n").map((l) => l.trim())
                .filter((l) => l.length > 0 && !l.startsWith("#"));
            expect(runnable, `${rel}: 找计划那一步没有真去调 bin/parax-plan-locate.ts —— ` +
                "写在注释里或别处不算，站在 b 上会静默拿到 a-b 的计划当验收标准")
                .toEqual(["bun ${PARAX_ROOT}/bin/parax-plan-locate.ts"]);
            // 只看**可执行行**：块里的注释正是在解释「为什么不能用 `*-<key>-plan-*.md`」，
            // 拿整块去匹配会把那句解释本身判成违规。
            expect(runnable.join("\n"),
                `${rel}: 找计划那一步又出现了裸 glob —— 它捞得到兄弟分支的计划`)
                .not.toMatch(/plan-\*\.md/);

            // AMBIGUOUS 的处置必须**紧跟这一步**，写在文件别处等于模型读到这一步时
            // 看不到它。窗口 1200 字是照实测取的：两份文件里都是 829 字
            // （中间隔着「用户指名的计划读不了要停」和 0/1/2+ 三档），留约 45% 余量。
            const after = t.slice(close, close + 1200);
            expect(after, `${rel}: 找计划那一步之后没有交代 AMBIGUOUS 怎么办，模型会自己挑一个`)
                .toMatch(/AMBIGUOUS[\s\S]{0,160}STOP/);
        }
    });
});
