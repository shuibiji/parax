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

// 台账记录类型和真实读取方
const LEDGER_TYPES: Record<string, {readers: string[]; note?: string}> = {
    "plan-review": {readers: ["implement", "codex", "dashboard"]},
    "plan-design-review": {readers: ["dashboard"]},
    "design-review-lite": {readers: ["dashboard"]},
    "plan-eng-review": {readers: ["implement", "codex", "dashboard"]},
    "plan-case-review": {readers: ["dashboard"]},
    "design-outside-voices": {readers: [], note: "Audit only; no consumer gate reads these records"},
    "qa": {readers: ["review"]},
    "review": {readers: ["ship", "codex", "dashboard"]},
    "codex-review": {readers: ["codex", "dashboard"]},
    "outside-voice": {
        readers: ["dashboard"],
        note: "Planning review voices retain their exact Plan binding",
    },
    "adversarial-review": {
        readers: ["dashboard"],
        note: "Dashboard reads the latest unfiltered record",
    },
    "ship": {
        readers: [],
        note: "Audit only; coverage and verification fields have no consumer",
    },
    "autoplan-voices": {
        readers: [],
        note: "Audit only; no consumer gate reads these records",
    },
};

// 当前只有审计价值且没有自动读取方的记录类型
const AUDIT_ONLY = new Set(
    Object.entries(LEDGER_TYPES)
        .filter(([, value]) => value.readers.length === 0)
        .map(([key]) => key),
);

const WRITTEN = writtenTypes();

describe("ledger writer and reader alignment", () => {
    test("discovers real ledger writes", () => {
        expect([...WRITTEN.keys()].sort()).toEqual(Object.keys(LEDGER_TYPES).sort());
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
        for (const [type, {readers}] of Object.entries(LEDGER_TYPES)) {
            expect(rows.includes(`\`${type}\``), type).toBe(readers.includes("dashboard"));
        }
    });

    test("every audit-only type has a prose declaration", () => {
        const declared: Record<string, {where: string; says: RegExp}> = {
            ship: {
                where: "skills/ship/SKILL.md",
                says: /no skill consumes these fields automatically today/,
            },
            "design-outside-voices": {
                where: "skills/ship/SKILL.md",
                says: /`design-outside-voices` records are audit-trail-only/,
            },
            "autoplan-voices": {
                where: "scripts/resolvers/gen-review-dashboard.ts",
                says: /audit-trail-only[\s\S]{0,200}no consumer gates on them/,
            },
        };
        const missing: string[] = [];
        for (const type of AUDIT_ONLY) {
            const declaration = declared[type];
            if (!declaration) {
                missing.push(`${type} has no declaration location`);
                continue;
            }
            if (!declaration.says.test(readFileSync(join(ROOT, declaration.where), "utf8"))) {
                missing.push(`${type} declaration is missing from ${declaration.where}`);
            }
        }
        expect(missing.join(", "), "Audit-only prose declarations are missing").toBe("");
    });

    test("Implement reads the independent CASE and validates the formal Plan without design run IDs", () => {
        const implement = read("skills/implement/SKILL.md");
        expect(implement).toContain("readPlanCase(basename(plan), snapshot.body, basename(dirname(plan)))");
        expect(implement).toContain('parax-case-validate.ts" "$PLAN_FILE"');
        expect(implement).toContain("PLAN_SNAPSHOT.approvedMockups");
        expect(implement).not.toContain("design_review_run_id");
        expect(implement).not.toContain("approved_mockup_run_ids");
    });
});

describe("audit-only prose accuracy", () => {
    test("Ship metrics state that no automatic consumer exists", () => {
        const text = read("skills/ship/SKILL.md");
        expect(text).toMatch(/no skill consumes these fields automatically today/);
        expect(text).not.toMatch(/so later sessions can track trends/);
    });
});

describe("planning review ledger write contract", () => {
    // 两个评审的台账写入合同位于各自分段产物
    const ledgerSections = ["plan-review", "plan-eng-review"].map(
        (skill) => [skill, `skills/${skill}/sections/review-sections.md`] as const,
    );

    test("CLI validates semantic input and generates writer-owned fields", () => {
        for (const [skill, relativePath] of ledgerSections) {
            const text = read(relativePath);
            expect(text, `${skill} does not state the production basename validation`)
                .toMatch(/requires planning-review records to carry a valid\s+plan basename|TypeScript validates the selected `PLAN_FILE`/);
            expect(text, `${skill} does not assign common fields to the writer`)
                .toMatch(/generates the timestamp and current commit before publication|`ts`, and `commit`, then atomically writes/);
            expect(text).not.toContain("plan_body_sha256");
        }
    });

    test("treats an unlogged review as un-run", () => {
        for (const [skill, relativePath] of ledgerSections) {
            expect(read(relativePath), `${skill} lacks the unlogged-review rule`)
                .toMatch(/an unlogged review equals an un-run review|If the record is still missing, leave its dependent steps paused/);
        }
    });

    test("states that downstream consumers read the ledger instead of the report", () => {
        for (const [skill, relativePath] of ledgerSections) {
            expect(read(relativePath), `${skill} lacks the ledger consumer rule`)
                .toMatch(/Downstream skills read the ledger record \(not the REPORT\)|consumers use the Ledger rather than the Plan report/);
        }
    });
});
