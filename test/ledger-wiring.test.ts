/**
 * @fileoverview 验证评审台账记录的写入方、读取方和留痕声明一致
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 列出所有生成 Skill 与分段产物
 * @returns 仓库相对路径
 */
function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

/**
 * 读取仓库内文件
 * @param relativePath 仓库相对路径
 * @returns 文件正文
 */
const read = (relativePath: string): string =>
    readFileSync(join(ROOT, relativePath), "utf8");

/**
 * 发现通过评审台账命令写入的记录类型
 * @returns 记录类型及写入 Skill
 */
function writtenTypes(): Map<string, Set<string>> {
    const output = new Map<string, Set<string>>();
    const batches: Record<string, string[]> = {
        "write-autoplan": ["plan-review", "plan-design-review", "plan-eng-review", "autoplan-voices"],
        "write-plan-review": ["plan-review", "outside-voice"],
        "write-plan-design-review": ["plan-design-review"],
        "write-design-outside-voices": ["design-outside-voices"],
    };
    for (const relativePath of products()) {
        const text = read(relativePath);
        const skill = relativePath.split("/")[1]!;
        const types = new Set<string>();
        for (const line of text.split("\n")) {
            const command = /^\s*(?:echo|printf|bun)\s.*parax-review-log\.ts"?\s+(write[\w-]*)\b/.exec(line)?.[1];
            if (!command) {
                continue;
            }
            if (command === "write") {
                const type = /"type"\s*:\s*"([a-z-]+)"/.exec(line)?.[1]
                    ?? (line.includes("$REVIEW_RECORD") ? "review" : undefined)
                    ?? (line.includes("$CASE_REVIEW_RECORD") ? "plan-case-review" : undefined)
                    ?? (line.includes("$QA_LEDGER_INPUT") ? "qa" : undefined)
                    ?? (line.includes("PARAX_CODEX_RECORD") ? "codex-review" : undefined);
                if (type) {
                    types.add(type);
                }
            } else {
                for (const type of batches[command] ?? []) {
                    types.add(type);
                }
            }
        }
        if (skill === "qa-only" && text.includes('"owner":"qa-only"') && /parax-review-log\.ts" write/.test(text)) {
            types.add("qa");
        }
        for (const type of types) {
            if (!output.has(type)) {
                output.set(type, new Set());
            }
            output.get(type)!.add(skill);
        }
    }
    return output;
}

// 各类台账在交付看板和审计说明中的归属
const LEDGER_TYPES = {
    "plan-review": "dashboard",
    "plan-design-review": "dashboard",
    "design-review-lite": "dashboard",
    "plan-eng-review": "dashboard",
    "plan-case-review": "dashboard",
    "design-outside-voices": "audit",
    qa: "review",
    review: "dashboard",
    "codex-review": "dashboard",
    "outside-voice": "dashboard",
    "adversarial-review": "dashboard",
    ship: "audit",
    "autoplan-voices": "audit",
};

const WRITTEN = writtenTypes();

describe("ledger writer and reader alignment", () => {
    test("discovers real ledger writes", () => {
        expect([...WRITTEN.keys()].sort()).toEqual(Object.keys(LEDGER_TYPES).sort());
        expect(WRITTEN.get("plan-case-review")).toEqual(new Set(["autoplan", "plan-case-review"]));
    });

    test("Review uses QA and QA-only ledger associations to read the selected run", () => {
        expect(WRITTEN.get("qa")).toEqual(new Set(["qa", "qa-only"]));
        const review = read("skills/review/SKILL.md");
        const [inputs, evidence] = review.split("### QA evidence");
        expect(inputs).toContain('parax-review-log.ts" read');
        const qa = evidence?.split("\n### ")[0];
        expect(qa).toMatch(/Ledger[^.]*run associations/i);
        expect(qa).toContain('QA_RUN_DIR="$QA_RUN_DIR" bun "${PARAX_ROOT}/bin/parax-qa-run.ts" read');
    });

    test("the generated Dashboard selects review types and excludes audit-only records", () => {
        const ship = read("skills/ship/SKILL.md");
        const rows = ship.split("**Rows.**")[1]!.split("\n\n")[0]!;
        for (const [type, reader] of Object.entries(LEDGER_TYPES)) {
            expect(rows.includes(`\`${type}\``), type).toBe(reader === "dashboard");
        }
    });

    test("every audit-only type has a prose declaration", () => {
        const ship = read("skills/ship/SKILL.md");
        const declared: Record<string, RegExp> = {
            ship: /no skill consumes these fields automatically today/,
            "design-outside-voices": /`design-outside-voices` records are audit-trail-only/,
            "autoplan-voices": /`autoplan-voices`[^.\n]*audit-trail-only[^.]*\. They get no table row and no consumer gates on them/,
        };
        for (const [type, reader] of Object.entries(LEDGER_TYPES)) {
            if (reader === "audit") {
                expect(ship, type).toMatch(declared[type]!);
            }
        }
    });
});

describe("planning review ledger write contract", () => {
    // 两个评审的台账写入合同位于各自分段产物
    const review = read("skills/plan-review/sections/review-sections.md");
    const engineering = read("skills/plan-eng-review/sections/review-sections.md");

    test("each planning review states its Plan validation and writer-owned fields", () => {
        expect(review).toContain("TypeScript validates the selected `PLAN_FILE`");
        expect(review).toContain("`ts`, and `commit`, then atomically writes");
        expect(engineering).toMatch(/requires planning-review records to carry a valid\s+plan basename/);
        expect(engineering).toContain("generates the timestamp and current commit before publication");
    });

    test("treats an unlogged review as un-run", () => {
        expect(review).toContain("If the record is still missing, leave its dependent steps paused");
        expect(engineering).toContain("an unlogged review equals an un-run review");
    });

    test("states that downstream consumers read the ledger instead of the report", () => {
        expect(review).toContain("consumers use the Ledger rather than the Plan report");
        expect(engineering).toContain("Downstream skills read the ledger record (not the REPORT)");
    });
});
