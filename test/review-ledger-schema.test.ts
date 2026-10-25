/**
 * @fileoverview 验证生成 Skill 和类型化 Autoplan 写入器的评审台账契约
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

/**
 * 收集生成 Skill 中的台账写入点
 * @returns 台账写入点
 */
function writeSites(): WriteSite[] {
    const sites: WriteSite[] = [];
    for (const rel of [...new Bun.Glob("skills/**/*.md").scanSync({cwd: ROOT})].sort()) {
        readFileSync(join(ROOT, rel), "utf8").split("\n").forEach((line, index) => {
            if (!line.includes("parax-review-log.ts write")) {
                return;
            }
            const payload = line.match(/(?:echo|printf '%s')\s+'(\{.*?\})'/)?.[1];
            if (!payload) {
                return;
            }
            const boundPlanReview = line.includes("parax-review-log.ts write-plan-review");
            const type = boundPlanReview
                ? "plan-review"
                : payload.match(/"type"\s*:\s*"([^"]+)"/)?.[1];
            if (!type) {
                return;
            }
            const keys = new Set([...payload.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g)].map((m) => m[1]!));
            if (boundPlanReview) {
                for (const field of ["type", "status", "plan"]) {
                    keys.add(field);
                }
            }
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

/**
 * 收集 Autoplan 类型化输入到台账记录的固定映射点
 * @returns Autoplan 台账映射点
 */
function autoplanWriteSites(): WriteSite[] {
    const file = "bin/parax-review-log.ts";
    const text = readFileSync(join(ROOT, file), "utf8");
    const start = text.indexOf("function readAutoplanReviewInput(");
    const end = text.indexOf("function validateReviewPlan(", start);
    if (start < 0 || end < 0) {
        throw new Error("Autoplan Review Ledger mapping is missing");
    }
    const section = text.slice(start, end);
    const planBound = new Set([
        "plan-review",
        "plan-design-review",
        "plan-eng-review",
    ]);
    return [...section.matchAll(
        /\{\s*type: "(plan-review|plan-design-review|plan-eng-review|autoplan-voices)"[\s\S]*?\n\s*\}/g,
    )].map((match) => {
        const type = match[1]!;
        const source = match[0];
        const keys = new Set(
            [...source.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*):/gm)]
                .map((field) => field[1]!),
        );
        if (planBound.has(type)) {
            keys.add("plan");
        }
        return {
            file,
            line: text.slice(0, start + match.index).split("\n").length,
            type,
            keys,
            payload: source
                .replace(/([A-Za-z_][A-Za-z0-9_]*):/g, '"$1":')
                .replace(/\s+/g, ""),
            command: "parax-review-log.ts write-autoplan",
        };
    });
}

/**
 * 收集 Plan Case 类型化完成事务的固定映射点
 * @returns Plan Case 台账映射点
 */
function planCaseWriteSites(): WriteSite[] {
    const file = "bin/parax-review-log.ts";
    const text = readFileSync(join(ROOT, file), "utf8");
    const start = text.indexOf('"Plan Case final review ledger"');
    const end = text.indexOf("process.stdout.write(`${JSON.stringify(written)}", start);
    if (start < 0 || end < 0) {
        throw new Error("Plan Case Review Ledger mapping is missing");
    }
    const section = text.slice(start, end);
    return [...section.matchAll(
        /\{\s*type: "(plan-case|outside-voice)"[\s\S]*?\n\s*\}/g,
    )].map((match) => {
        const source = match[0];
        return {
            file,
            line: text.slice(0, start + match.index).split("\n").length,
            type: match[1]!,
            keys: new Set(
                [...source.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*):/gm)]
                    .map((field) => field[1]!),
            ),
            payload: source
                .replace(/([A-Za-z_][A-Za-z0-9_]*):/g, '"$1":')
                .replace(/\s+/g, ""),
            command: "parax-review-log.ts write-plan-case",
        };
    });
}

/**
 * 收集 standalone Plan Review 事务中的 Outside Voice 映射点
 * @returns Plan Review Outside Voice 台账映射点
 */
function planReviewOutsideVoiceWriteSites(): WriteSite[] {
    const file = "bin/parax-review-log.ts";
    const text = readFileSync(join(ROOT, file), "utf8");
    const start = text.indexOf("if (input.outsideVoice !== null)");
    const end = text.indexOf("return writeReviewRecords", start);
    if (start < 0 || end < 0) {
        throw new Error("Plan Review Outside Voice Ledger mapping is missing");
    }
    const section = text.slice(start, end);
    const match = /\{\s*type: "outside-voice"[\s\S]*?\n\s*\}/.exec(section);
    if (!match) {
        throw new Error("Plan Review Outside Voice record is missing");
    }
    const source = match[0];
    return [{
        file,
        line: text.slice(0, start + match.index).split("\n").length,
        type: "outside-voice",
        keys: new Set(
            [...source.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*):/gm)]
                .map((field) => field[1]!),
        ),
        payload: source
            .replace(/([A-Za-z_][A-Za-z0-9_]*):/g, '"$1":')
            .replace(/\s+/g, ""),
        command: "parax-review-log.ts write-plan-review",
    }];
}

const sites = [
    ...writeSites(),
    ...autoplanWriteSites(),
    ...planCaseWriteSites(),
    ...planReviewOutsideVoiceWriteSites(),
];

/**
 * 筛选指定类型的台账写入点
 * @param type 台账类型
 * @returns 匹配的写入点
 */
const forType = (type: string): WriteSite[] => sites.filter((site) => site.type === type);

/**
 * 断言台账写入点包含必需字段
 * @param site 台账写入点
 * @param required 必需字段
 */
function expectFields(site: WriteSite, required: string[]): void {
    for (const field of required) {
        expect(site.keys.has(field), `${site.file}:${site.line} is missing ${field}`).toBe(true);
    }
}

describe("review ledger schema scenario 1", () => {
    test("review ledger schema scenario 2", () => {
        expect(sites.length).toBeGreaterThanOrEqual(14);
        expect(new Set(sites.map((s) => s.type))).toEqual(new Set([
            "plan-review",
            "plan-design-review",
            "plan-eng-review",
            "plan-case-review",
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

    test("writer-owned common fields stay out of every producer payload", () => {
        for (const site of sites) {
            expectFields(site, ["type", "status"]);
            for (const field of ["ts", "commit"]) {
                expect(site.keys.has(field), `${site.file}:${site.line} supplies writer-owned ${field}`)
                    .toBe(false);
            }
        }
    });

    test("review ledger schema scenario 4", () => {
        const planReview = forType("plan-review");
        const autoplan = planReview.filter((site) => site.payload.includes('"via":"autoplan"'));
        const standalone = planReview.filter((site) => !site.keys.has("via"));
        expect(planReview.length).toBeGreaterThanOrEqual(2);
        for (const site of planReview) {
            expectFields(site, ["plan", "issues_found", "unresolved"]);
        }
        expect(autoplan.length, "plan-review lacks the Autoplan source").toBeGreaterThan(0);
        for (const site of autoplan) {
            for (const field of [
                "critical_gaps", "mode", "scope_proposed", "scope_accepted", "scope_deferred",
            ]) {
                expect(site.keys.has(field), `${site.file}:${site.line} changes the Autoplan schema`)
                    .toBe(false);
            }
        }
        expect(standalone.length, "plan-review lacks a standalone record").toBeGreaterThan(0);
        for (const site of standalone) {
            expectFields(site, [
                "critical_gaps", "mode", "scope_proposed", "scope_accepted", "scope_deferred",
            ]);
        }

        const engineering = forType("plan-eng-review");
        expect(engineering.length).toBeGreaterThanOrEqual(2);
        for (const site of engineering) {
            expectFields(site, [
                "plan", "issues_found", "unresolved", "critical_gaps", "mode",
            ]);
            expect(site.keys.has("design_review_run_id")).toBe(false);
            expect(site.keys.has("approved_mockup_run_ids")).toBe(false);
        }
        expect(engineering.some((site) => site.payload.includes('"via":"autoplan"')),
            "plan-eng-review lacks the Autoplan source").toBe(true);
        expect(engineering.some((site) => !site.keys.has("via")),
            "plan-eng-review lacks a standalone record").toBe(true);
    });

    test("plan-design-review records are plan-bound without design run IDs", () => {
        const matching = forType("plan-design-review");
        expect(matching.length).toBeGreaterThanOrEqual(2);
        for (const site of matching) {
            expectFields(site, site.keys.has("via")
                ? ["plan", "issues_found", "unresolved", "visual_status"]
                : ["plan", "initial_score", "overall_score", "unresolved", "decisions_made"]);
            expect(site.keys.has("design_review_run_id")).toBe(false);
            expect(site.keys.has("approved_mockup_run_ids")).toBe(false);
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
                "unresolved",
            ]);
        }

        const lite = forType("design-review-lite");
        expect(lite).toHaveLength(1);
        expectFields(lite[0]!, [
            "frontend_files", "findings", "mechanical_issues", "unresolved_visual_recommendations",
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
        expect(matching[0]!.keys.has("via"), "direct plan-case-review must not claim an orchestrator")
            .toBe(false);
    });

    test("planning Outside Voice records carry a Plan while branch audits do not", () => {
        const adversarial = forType("adversarial-review");
        expect(adversarial.length).toBeGreaterThan(0);
        for (const site of adversarial) {
            expectFields(site, ["source"]);
            expect(site.keys.has("plan"), `${site.file}:${site.line} branch records must not include plan`)
                .toBe(false);
        }

        const outside = forType("outside-voice");
        expect(outside.length).toBeGreaterThanOrEqual(3);
        for (const site of outside) {
            expectFields(site, ["source", "phase", "consensus_confirmed", "consensus_disagree"]);
            const planningReview = ["plan-review", "plan-eng-review"]
                .some((phase) => site.payload.includes(`"phase":"${phase}"`));
            if (planningReview) {
                expectFields(site, ["plan", "findings"]);
            } else {
                expect(site.keys.has("plan"), `${site.file}:${site.line} branch records must not include plan`)
                    .toBe(false);
                expect(site.keys.has("findings"), `${site.file}:${site.line} branch records must not include findings`)
                    .toBe(false);
            }
        }
        expect(outside.filter((site) => site.payload.includes('"phase":"plan-review"')))
            .toHaveLength(1);
    });

    test("review ledger schema scenario 6", () => {
        const matching = forType("outside-voice")
            .filter((site) => site.command.startsWith("echo "));
        expect(matching.map((site) => site.file).sort()).toEqual([
            "skills/plan-eng-review/sections/review-sections.md",
        ]);

        const root = mkdtempSync(join(tmpdir(), "parax-review-ledger-"));
        const home = join(root, "home");
        const repo = join(root, "repo");
        mkdirSync(home);
        mkdirSync(repo);
        const env = {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
        };
        /**
         * 在隔离仓库执行命令
         * @param argv 命令参数
         * @returns 子进程结果
         */
        const run = (argv: string[]) => Bun.spawnSync(argv, {
            cwd: repo,
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        /**
         * 解码子进程输出
         * @param bytes 输出字节
         * @returns 文本内容
         */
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
                        '"source":"codex-only|subagent-only"',
                        '"source":"subagent-only"',
                    )
                    .replace('"plan":"<basename>"', '"plan":"tester--main-plan-20261005-120000.md"')
                    .replace('"findings":N', '"findings":0');
                expect(command, `${site.file}:${site.line} retained placeholder values`).not.toBe(site.command);
                expect(command).not.toContain("clean|issues_found");
                expect(command).not.toContain("codex-only|subagent-only");
                expect(command).not.toContain("<basename>");
                expect(command).not.toContain('"findings":N');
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
            expect(records.map((record) => record["phase"])).toEqual([
                "plan-eng-review",
            ]);
            for (const record of records) {
                expect(record["type"]).toBe("outside-voice");
                expect(record["status"]).toBe("clean");
                expect(record["source"]).toBe("subagent-only");
                expect(record["plan"]).toBe("tester--main-plan-20261005-120000.md");
                expect(record["findings"]).toBe(0);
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

    test("every Review Ledger consumer distinguishes absence from malformed data", () => {
        const consumers = [
            "scripts/resolvers/gen-review-dashboard.ts",
            "scripts/resolvers/gen-review-cross-dedup.ts",
            "scripts/resolvers/gen-exit-plan-mode-gate.ts",
            "skills/plan-case-review/SKILL.md.tmpl",
            "skills/plan-eng-review/SKILL.md.tmpl",
            "skills/implement/SKILL.md.tmpl",
            "skills/review/SKILL.md.tmpl",
            "skills/codex/SKILL.md.tmpl",
        ];
        for (const rel of consumers) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            expect(text, `${rel} does not stop on malformed Review Ledger data`)
                .toMatch(/malformed/);
            expect(text, `${rel} does not define the optional-absence state`)
                .toMatch(/empty array|absent|no prior review/);
        }
    });

    test("review ledger schema scenario 11", () => {
        // findings 字段必须满足跨轮去重消费者的输入契约
        for (const rel of ["skills/review/SKILL.md", "skills/ship/sections/pre-merge-review.md"]) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            for (const field of ["action", "fingerprint", "file", "confidence"]) {
                expect(text, `${rel} does not document findings.${field}`).toContain(`\`${field}\``);
            }
        }
    });

    /**
     * 验证落账字段示例与跨轮去重契约一致
     */
    describe("review ledger schema scenario 12", () => {
        /**
         * 提取 findings 字段后的 JSON 示例
         * @param rel Skill 相对路径
         * @returns JSON 示例
         */
        function findingsShape(rel: string): string {
            const text = readFileSync(join(ROOT, rel), "utf8");
            // 锚定字段说明标题，不依赖标题后的说明文字
            const anchor = "`findings` = array of per-finding records";
            const from = text.indexOf(anchor);
            if (from < 0) {
                throw new Error(`${rel} has no findings field list`);
            }
            const rest = text.slice(from + anchor.length);
            const json = /\{[^{}]*"fingerprint"[^{}]*\}/.exec(rest);
            if (!json) {
                throw new Error(`${rel} has no JSON example after the findings list`);
            }
            return json[0];
        }

        // Ship 产物在落账位置单独声明 findings 形状
        const SITES = ["skills/ship/sections/pre-merge-review.md"];

        test("review ledger schema scenario 13", () => {
            for (const rel of SITES) {
                expect(findingsShape(rel).length, `${rel} produced an empty example`).toBeGreaterThan(20);
            }
        });

        test("review ledger schema scenario 14", () => {
            // 读端只接受关键字段完整的跳过项
            for (const rel of SITES) {
                const shape = findingsShape(rel);
                // 数字占位符归一化后解析，其余字段保留原始形状
                const obj = JSON.parse(shape.replace(/:\s*N\b/g, ":0")) as Record<string, unknown>;
                for (const field of ["fingerprint", "action", "file", "file_sha"]) {
                    expect(Object.hasOwn(obj, field), `${rel} findings omit ${field}`).toBe(true);
                    const v = obj[field];
                    expect(typeof v, `${rel} ${field} is not a string: ${JSON.stringify(v)}`)
                        .toBe("string");
                    expect((v as string).trim().length,
                        `${rel} ${field} is empty`).toBeGreaterThan(0);
                }
                // confidence 使用非空数字占位符
                expect(Object.hasOwn(obj, "confidence"), `${rel} findings omit confidence`).toBe(true);
                expect(shape, `${rel} confidence has no placeholder`).toMatch(/"confidence"\s*:\s*[^,}\s"]/);
                expect(shape, `${rel} confidence is null`).not.toMatch(/"confidence"\s*:\s*null/);
            }
        });

        test("review ledger schema scenario 15", () => {
            // 产物字段与去重生成器的权威形状保持一致
            const src = readFileSync(
                join(ROOT, "scripts/resolvers/gen-review-cross-dedup.ts"), "utf8");
            const canonical = /\{ "fingerprint":[^}]*\}/.exec(src);
            expect(canonical, "canonical dedup shape is missing").not.toBeNull();
            for (const field of ["fingerprint", "action", "file", "confidence"]) {
                expect(canonical![0], `canonical dedup shape omits ${field}`).toContain(`"${field}"`);
            }
        });
    });
});
