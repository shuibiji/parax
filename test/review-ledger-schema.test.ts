/**
 * @fileoverview 台账写入契约。
 *
 * 扫的是**最终产物**（skills 下渲染完的 .md），不是模板：一部分写入点由 resolver
 * 注入（对抗评审、外部意见），只扫 .tmpl 会整类漏掉，还会让"独立模式那份记录"
 * 从来不被检查。字段要求按真实消费者定：仪表盘 gen-review-dashboard 规定
 * 分支级记录不带 plan、没有 via 就是独立运行；去重 gen-review-cross-dedup 规定
 * findings 每项要有 action/fingerprint/file/confidence。
 */
import {describe, test, expect} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

interface WriteSite {
    file: string;
    line: number;
    type: string;
    keys: Set<string>;
    payload: string;
    command: string;
}

function writeSites(): WriteSite[] {
    const sites: WriteSite[] = [];
    for (const rel of [...new Bun.Glob("skills/**/*.md").scanSync({cwd: ROOT})].sort()) {
        readFileSync(join(ROOT, rel), "utf8").split("\n").forEach((line, index) => {
            if (!line.includes("parax-review-log.ts write")) { return; }
            const payload = line.match(/echo\s+'(\{.*?\})'/)?.[1];
            if (!payload) { return; }
            const type = payload.match(/"type"\s*:\s*"([^"]+)"/)?.[1];
            if (!type) { return; }
            const keys = new Set([...payload.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g)].map((m) => m[1]!));
            sites.push({
                file: rel,
                line: index + 1,
                type,
                keys,
                payload,
                command: line.trim(),
            });
        });
    }
    return sites;
}

const sites = writeSites();
const forType = (type: string): WriteSite[] => sites.filter((s) => s.type === type);

function expectFields(site: WriteSite, required: string[]): void {
    for (const field of required) {
        expect(site.keys.has(field), `${site.file}:${site.line} 缺字段 ${field}`).toBe(true);
    }
}

describe("review ledger schema scenario 1", () => {
    test("review ledger schema scenario 2", () => {
        expect(sites.length).toBeGreaterThanOrEqual(14);
        expect(new Set(sites.map((s) => s.type))).toEqual(new Set([
            "plan-review",
            "plan-design-review",
            "plan-eng-review",
            "plan-case",
            "autoplan-voices",
            "outside-voice",
            "adversarial-review",
            "codex-review",
            "design-review",
            "design-review-lite",
            "review",
            "qa",
            "ship",
        ]));
    });

    test("review ledger schema scenario 3", () => {
        for (const site of sites) { expectFields(site, ["type", "ts", "status", "commit"]); }
    });

    test("review ledger schema scenario 4", () => {
        for (const type of ["plan-review", "plan-eng-review"]) {
            const matching = forType(type);
            expect(matching.length).toBeGreaterThanOrEqual(2);
            for (const site of matching) { expectFields(site, ["plan", "issues_found", "unresolved"]); }
            // via 是可选的：仪表盘把"没有 via"读作独立运行。两种都必须真实存在，
            // 否则要么独立那份没被写、要么编排来源没被标注。
            expect(matching.some((s) => s.payload.includes('"via":"autoplan"')), `${type} 缺 autoplan 来源`).toBe(true);
            expect(matching.some((s) => !s.keys.has("via")), `${type} 缺独立运行那份`).toBe(true);
        }
    });

    test("plan-design-review records are plan-bound and preserve visual plus approved-run evidence", () => {
        const matching = forType("plan-design-review");
        expect(matching.length).toBeGreaterThanOrEqual(2);
        for (const site of matching) {
            expectFields(site, [
                "plan", "issues_found", "unresolved", "visual_status",
                "design_review_run_id", "approved_mockup_run_ids",
            ]);
        }
        expect(matching.some((site) => site.payload.includes('"via":"autoplan"'))).toBe(true);
        expect(matching.some((site) => !site.keys.has("via"))).toBe(true);
    });

    test("full and lite Design reviews keep separate ownership and evidence fields", () => {
        const full = forType("design-review");
        expect(full.length).toBe(2);
        expect(full.filter((site) => site.keys.has("plan"))).toHaveLength(1);
        expect(full.filter((site) => !site.keys.has("plan"))).toHaveLength(1);
        for (const site of full) {
            expectFields(site, [
                "mode", "audit_id", "report_path", "issues_found", "issues_fixed",
                "unresolved", "commit", "ts",
            ]);
        }

        const lite = forType("design-review-lite");
        expect(lite).toHaveLength(1);
        expectFields(lite[0]!, [
            "frontend_files", "mechanical_issues", "unresolved_visual_recommendations",
            "commit", "ts",
        ]);
        expect(lite[0]!.keys.has("plan")).toBe(false);
        expect(lite[0]!.keys.has("audit_id")).toBe(false);
        expect(lite[0]!.keys.has("report_path")).toBe(false);
    });

    test("QA records preserve run authority and the optional Plan placeholder", () => {
        const matching = forType("qa");
        expect(matching).toHaveLength(2);
        for (const site of matching) {
            expectFields(site, ["owner", "run_id", "qa_result", "unverified", "current"]);
        }
        expect(matching.filter((site) => site.keys.has("plan"))).toHaveLength(2);
        expect(matching.map((site) => site.payload.match(/"owner":"([^"]+)"/)?.[1]).sort())
            .toEqual(["qa", "qa-only"]);
        expect(matching.every((site) => site.payload.includes("selected-plan-basename-only-when-present"))).toBe(true);
    });

    test("plan-case has one direct plan-bound completion record", () => {
        const matching = forType("plan-case");
        expect(matching.length).toBe(1);
        expectFields(matching[0]!, ["plan"]);
        expect(matching[0]!.payload, `${matching[0]!.file}:${matching[0]!.line} only completed CASE can be recorded`)
            .toContain('"status":"clean"');
        expect(matching[0]!.keys.has("via"), "direct plan-case must not claim an orchestrator")
            .toBe(false);
    });

    test("review ledger schema scenario 5", () => {
        for (const type of ["adversarial-review", "outside-voice"]) {
            const matching = forType(type);
            expect(matching.length).toBeGreaterThan(0);
            for (const site of matching) {
                expectFields(site, ["source"]);
                expect(site.keys.has("plan"), `${site.file}:${site.line} 分支级记录不该带 plan`).toBe(false);
            }
        }
    });

    test("review ledger schema scenario 6", () => {
        const matching = forType("outside-voice");
        expect(matching.map((site) => site.file).sort()).toEqual([
            "skills/plan-case/SKILL.md",
            "skills/plan-eng-review/sections/review-sections.md",
            "skills/plan-review/sections/review-sections.md",
        ]);

        const root = mkdtempSync(join(tmpdir(), "parax-review-ledger-"));
        const home = join(root, "home");
        const repo = join(root, "repo");
        mkdirSync(home);
        mkdirSync(repo);
        const env = {...process.env, HOME: home, PARAX_ROOT: ROOT};
        const run = (argv: string[]) => Bun.spawnSync(argv, {
            cwd: repo,
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        const output = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

        try {
            for (const args of [
                ["init", "-b", "main"],
                ["config", "user.name", "parax test"],
                ["config", "user.email", "test@parax.invalid"],
            ]) {
                const result = run(["git", ...args]);
                expect(result.exitCode, output(result.stderr)).toBe(0);
            }
            writeFileSync(join(repo, "README.md"), "fixture\n");
            for (const args of [
                ["add", "README.md"],
                ["commit", "-m", "fixture"],
            ]) {
                const result = run(["git", ...args]);
                expect(result.exitCode, output(result.stderr)).toBe(0);
            }
            const headResult = run(["git", "rev-parse", "--short", "HEAD"]);
            expect(headResult.exitCode, output(headResult.stderr)).toBe(0);
            const head = output(headResult.stdout).trim();

            for (const site of matching) {
                const command = site.command
                    .replace('"status":"clean|issues_found"', '"status":"clean"')
                    .replace(
                        '"source":"codex+subagent|codex-only|subagent-only|unavailable"',
                        '"source":"subagent-only"',
                    )
                    .replace('"consensus_confirmed":N', '"consensus_confirmed":0')
                    .replace('"consensus_disagree":N', '"consensus_disagree":0')
                    .replace('"commit":"<short-sha>"', `"commit":"${head}"`);
                expect(command, `${site.file}:${site.line} 的示例值没有被替换`).not.toBe(site.command);
                expect(command).not.toContain("clean|issues_found");
                expect(command).not.toContain("codex+subagent|codex-only");
                expect(command).not.toMatch(/consensus_(?:confirmed|disagree)":N/);

                const result = run(["bash", "-c", command]);
                expect(result.exitCode, `${site.file}:${site.line}\n${output(result.stderr)}`).toBe(0);
            }

            const readResult = run([
                "bun",
                join(ROOT, "bin/parax-review-log.ts"),
                "read",
            ]);
            expect(readResult.exitCode, output(readResult.stderr)).toBe(0);
            const [recordsText] = output(readResult.stdout).split("\n---HEAD---\n", 1);
            const records = JSON.parse(recordsText ?? "") as Array<Record<string, unknown>>;
            expect(records.map((record) => record["phase"]).sort()).toEqual([
                "plan-case",
                "plan-eng-review",
                "plan-review",
            ]);
            for (const record of records) {
                expect(record["type"]).toBe("outside-voice");
                expect(record["status"]).toBe("clean");
                expect(record["source"]).toBe("subagent-only");
                expect(record["consensus_confirmed"]).toBe(0);
                expect(record["consensus_disagree"]).toBe(0);
                expect(record["commit"]).toBe(head);
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("review ledger schema scenario 7", () => {
        const matching = forType("autoplan-voices");
        expect(matching.map((site) =>
            site.payload.match(/"phase":"([^"]+)"/)?.[1]
        ).sort()).toEqual([
            "plan-eng-review",
            "plan-review",
        ]);
        for (const site of matching) {
            expectFields(site, ["source", "phase", "via", "consensus_confirmed", "consensus_disagree"]);
        }
    });

    test("review ledger schema scenario 8", () => {
        const reviews = forType("review");
        expect(reviews.length).toBe(2);
        for (const site of reviews) {
            expectFields(site, ["plan", "issues_found", "critical", "informational", "quality_score", "findings", "checklists"]);
        }
        const shipReview = reviews.find((s) => s.file.includes("ship/sections/"));
        expect(shipReview).toBeDefined();
        expect(shipReview!.payload).toContain('"via":"ship"');
    });

    test("review ledger schema scenario 9", () => {
        const matching = forType("ship");
        expect(matching.length).toBe(1);
        expectFields(matching[0]!, [
            "plan", "version", "coverage_pct", "plan_items_total", "plan_items_done", "verification_result",
        ]);
    });

    test("review ledger schema scenario 10", () => {
        // 这是审计语义，不再是 implement 的硬闸。implement 读最近一条
        // plan-eng-review：clean 正常继续；issues_found + risk_accepted 带着既有的
        // 理由/缓解措施继续；其余形状强烈建议重审，并要求用户明确确认后才继续。
        //
        // 写方有两个，机制不同，所以要分别盯：
        //   - plan-eng-review/sections/… 由 {{PARAX_REVIEW_LOG}} 注入，自动带上
        //   - autoplan/SKILL.md 是手写 echo，绕开 resolver —— 它曾经就漏了这一段，
        //     后果是同一份已接受风险从 autoplan 来时丢掉了理由和缓解措施，implement
        //     只能把它当普通未解决评审再次警告；单独 plan-eng-review 则保留完整语义。
        const writers = forType("plan-eng-review").map((s) => s.file);
        expect(writers.length, "没有任何地方写 plan-eng-review 记录，评审建议无证据来源").toBeGreaterThanOrEqual(2);
        for (const rel of new Set(writers)) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            expect(text, `${rel} 写 plan-eng-review 记录却没说明 risk_accepted 怎么写`)
                .toContain("risk_accepted");
            // implement 那边点名要读的三个子字段
            for (const sub of ["by", "reason", "mitigations"]) {
                expect(text, `${rel} 的 risk_accepted 没说明 ${sub}`).toContain(sub);
            }
            // 接受风险时 status 必须仍是 issues_found —— 拿它把红写成绿正是要禁的
            expect(text, `${rel} 没写明接受风险时 status 仍为 issues_found`)
                .toMatch(/status\D{0,80}issues_found|issues_found\D{0,80}status/);
        }

        // 读方：唯一消费者必须真的认这个块，否则写方那半就成了死代码
        expect(readFileSync(join(ROOT, "skills/implement/SKILL.md"), "utf8"),
            "implement 不再读 risk_accepted，两个写入点就白写了")
            .toContain("risk_accepted");

        // 契约的权威定义在 resolver 里；手写块与它必须同源，否则改一处漏一处
        expect(readFileSync(join(ROOT, "scripts/resolvers/gen-parax-review-log.ts"), "utf8"),
            "resolver 契约里没有 risk_accepted，注入那半失效")
            .toContain("risk_accepted");
    });

    test("review ledger schema scenario 11", () => {
        // 去重靠 action / fingerprint / file / confidence；写 findings 的产物里必须讲清楚怎么写，
        // 否则下一轮抑制拿不到判据。
        for (const rel of ["skills/review/SKILL.md", "skills/ship/sections/pre-merge-review.md"]) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            for (const field of ["action", "fingerprint", "file", "confidence"]) {
                expect(text, `${rel} 没有说明 findings 的 ${field}`).toContain(`\`${field}\``);
            }
        }
    });

    /**
     * 上面那条**对整份文件搜**，所以挡不住这次真出的事：
     * 产物前半段的跨轮去重说明里提过 `file`，而后半段落账那份自己的字段清单漏了它 ——
     * 两处都在同一个文件里，整文件 toContain 照样绿。这与 `-1 < 任何正数` 同一类病：
     * 判据太松，坏了也不红。
     *
     * 所以这一组把判据锚到**那份清单本身**：紧跟 "`findings` = array of per-finding
     * records:" 之后的那个 JSON 例子。它是离真正落账命令最近的一份说明，模型照它写。
     */
    describe("review ledger schema scenario 12", () => {
        /**
 * 抽出紧跟在 findings 字段说明之后的 JSON 例子。抽不到就抛 —— 不许空转
 */
        function findingsShape(rel: string): string {
            const text = readFileSync(join(ROOT, rel), "utf8");
            // 锚点只取到 "`findings` = array of per-finding records"，**不含后面的措辞** ——
            // 我第一版把冒号也写进锚点，改文案时顺手加了一句解释，锚点当场失配。
            // 判据不该被同一次改动里的散文措辞带崩。
            const anchor = "`findings` = array of per-finding records";
            const from = text.indexOf(anchor);
            if (from < 0) {
                throw new Error(`${rel} 里找不到 findings 的字段清单`);
            }
            const rest = text.slice(from + anchor.length);
            const json = /\{[^{}]*"fingerprint"[^{}]*\}/.exec(rest);
            if (!json) {
                throw new Error(`${rel} 的 findings 清单后面没有 JSON 例子`);
            }
            return json[0];
        }

        // 现在只有 ship 在落账处另写了一份;review 那边形状由去重段自己给出。
        const SITES = ["skills/ship/sections/pre-merge-review.md"];

        test("review ledger schema scenario 13", () => {
            for (const rel of SITES) {
                expect(findingsShape(rel).length, `${rel} 抽出来是空的`).toBeGreaterThan(20);
            }
        });

        test("review ledger schema scenario 14", () => {
            // 读端只收 fingerprint 与 file 都非空、且 action 为 skipped 的条目
            // (scripts/resolvers/gen-review-cross-dedup.ts:39-48)。清单漏掉 file,
            // 这条流程写出来的记录下一轮**全被过滤掉** —— 用户说过"不用管"的问题
            // 会再冒出来一次,而且不报错。
            for (const rel of SITES) {
                const shape = findingsShape(rel);
                // 真解析成对象再判。只查字段名会被 `"file":""` 骗过去;只加一条
                // "不等于空串"的反向正则,又会被 `"file":null` 骗过去 —— 读端要的是
                // **非空字符串**,判据就该判到那一层。
                // 清单里数字位写的是占位符 N(不是合法 JSON),解析前先把它归一成 0;
                // 判"给没给东西"用下面的原文,不用这个归一值。
                const obj = JSON.parse(shape.replace(/:\s*N\b/g, ":0")) as Record<string, unknown>;
                for (const field of ["fingerprint", "action", "file", "file_sha"]) {
                    expect(Object.hasOwn(obj, field), `${rel} 的 findings 清单漏了 ${field}`).toBe(true);
                    const v = obj[field];
                    expect(typeof v, `${rel} 的 ${field} 不是字符串(${JSON.stringify(v)}),读端会当它不存在`)
                        .toBe("string");
                    expect((v as string).trim().length,
                        `${rel} 的 ${field} 是空占位符,读端要的是非空`).toBeGreaterThan(0);
                }
                // confidence 是数字位。判它在、且原文里真给了占位符(不是 null/空)。
                expect(Object.hasOwn(obj, "confidence"), `${rel} 的清单漏了 confidence`).toBe(true);
                expect(shape, `${rel} 的 confidence 没给占位符`).toMatch(/"confidence"\s*:\s*[^,}\s"]/);
                expect(shape, `${rel} 的 confidence 写成了 null`).not.toMatch(/"confidence"\s*:\s*null/);
            }
        });

        test("review ledger schema scenario 15", () => {
            // 同一份产物里两处说法不一致时,模型照哪份写都有依据 —— 这次就是照后面那份
            // 写的。这条钉住两处同源。
            const src = readFileSync(
                join(ROOT, "scripts/resolvers/gen-review-cross-dedup.ts"), "utf8");
            const canonical = /\{ "fingerprint":[^}]*\}/.exec(src);
            expect(canonical, "去重生成器里那份权威写法不见了").not.toBeNull();
            for (const field of ["fingerprint", "action", "file", "confidence"]) {
                expect(canonical![0], `权威写法自己漏了 ${field}`).toContain(`"${field}"`);
            }
        });
    });
});
