/**
 * @fileoverview 验证 Design 产物在生成 Skill 之间的生产与消费矩阵
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 合并指定 Skill 的生成正文和分段正文
 * @param skill Skill 名称
 * @returns 参与消费检查的完整正文
 */
function effectiveSkill(skill: string): string {
    const root = join(ROOT, "skills", skill);
    const files: string[] = [];

    /**
     * 递归收集生成后的 Markdown 文件
     * @param directory 当前目录
     */
    const walk = (directory: string): void => {
        for (const name of readdirSync(directory)) {
            const path = join(directory, name);
            if (statSync(path).isDirectory()) {
                walk(path);
            } else if (path.endsWith(".md") && !path.endsWith(".tmpl")) {
                files.push(path);
            }
        }
    };
    walk(root);
    return files.sort().map((path) => readFileSync(path, "utf8")).join("\n");
}

type Products = Record<string, string>;

/**
 * 读取 Design 流程相关的生成 Skill 正文
 * @returns Skill 名称到正文的映射
 */
function products(): Products {
    return Object.fromEntries([
        "design-consultation",
        "design-shotgun",
        "design-html",
        "design-review",
        "plan-design-review",
        "plan-case",
        "implement",
        "review",
        "ship",
    ].map((skill) => [skill, effectiveSkill(skill)]));
}

/**
 * 检查 Design 产物的生产方与消费方接线
 * @param value Skill 正文映射
 * @returns 缺失或越权的接线问题
 */
function matrixProblems(value: Products): string[] {
    const problems: string[] = [];

    /**
     * 要求指定 Skill 包含生产命令标记
     * @param skill Skill 名称
     * @param marker 命令或产物标记
     * @param label 合同名称
     */
    const require = (skill: string, marker: string, label: string): void => {
        if (!value[skill]?.includes(marker)) {
            problems.push(`${label}: ${skill} lacks ${marker}`);
        }
    };

    require("design-consultation", "parax-design.ts system write", "root DESIGN producer");
    require("design-consultation", "<design-system-input.json>", "root DESIGN semantic input");
    require("design-consultation", "DESIGN_SYSTEM_EXPECTED_DIGEST", "root DESIGN digest guard");
    require("design-consultation", "design-proposal-replace-staged", "Plan DESIGN proposal producer");
    for (const skill of ["plan-design-review", "design-shotgun", "design-html", "design-review"]) {
        require(skill, "parax-design.ts system check", "root DESIGN consumer");
        require(skill, "Do not read root `DESIGN.md` directly", "strict root DESIGN consumer");
    }
    require("implement", "parax-design.ts system write", "approved Plan DESIGN materializer");
    require("implement", "<design-system-input.json>", "Plan DESIGN semantic materializer");
    require("implement", "DESIGN_SYSTEM_EXPECTED_DIGEST", "Plan DESIGN digest guard");
    require("ship", "parax-design.ts system check", "static Design review consumer");
    require(
        "ship",
        "Do not read the returned `target` or root `DESIGN.md` directly",
        "strict static Design consumer",
    );

    require("plan-design-review", "PLAN_SNAPSHOT.proposedDesign", "Plan DESIGN review consumer");
    require("implement", "PLAN_SNAPSHOT.proposedDesign", "Plan DESIGN implementation consumer");

    require("design-consultation", "taste show", "Taste consultation consumer");
    require("design-shotgun", "taste show", "Taste shotgun consumer");

    for (const skill of ["design-consultation", "design-shotgun", "plan-design-review"]) {
        require(skill, "parax-design.ts run create", "Design Run producer");
        require(skill, "parax-design.ts image import", "Design variant producer");
        require(skill, "parax-design.ts board render", "Design board consumer");
        require(skill, "parax-design.ts board publish", "Design board publication consumer");
        require(skill, "parax-design.ts board reload", "Design board reload consumer");
        require(skill, "parax-design.ts feedback pending", "pending Design feedback consumer");
        require(skill, "parax-design.ts feedback submitted", "submitted Design feedback consumer");
        require(skill, "parax-design.ts run approve", "Design approval producer");
        require(skill, "parax-design.ts approval read", "Design approval consumer");
        require(skill, "Every Design Runtime", "strict Design Run failure contract");
    }
    require("design-html", "parax-design.ts run list", "Design Run candidate consumer");
    require("design-html", "parax-design.ts run create", "HTML Design Run producer");
    require("implement", "parax-design.ts run show", "approved Design Run consumer");

    require("design-html", "finalized write", "finalized prototype producer");
    require("design-html", "finalized read", "finalized evolve consumer");
    require("design-html", "finalized dependencies", "finalized dependency readback");
    require("design-html", "Every finalized command", "strict finalized failure contract");
    require("implement", "finalized read", "finalized implementation consumer");
    require("implement", "finalized dependencies", "framework dependency consumer");
    require("design-review", "finalized read", "finalized comparison consumer");

    for (const action of ["create", "add-screenshot", "finalize", "read"]) {
        require("design-review", `audit ${action}`, "Design audit producer and readback");
    }
    require("design-review", "Every Design audit command", "strict Design audit failure contract");
    require("plan-case", "parax-visual-target", "CASE visual target producer");
    for (const action of ["init", "compare", "finalize"]) {
        require("design-review", `parax-visual-compare.ts ${action}`, "visual comparison producer");
    }
    require("review", "parax-visual-compare.ts check-current", "current visual review consumer");
    require("ship", "parax-visual-compare.ts check-current", "current visual Ship consumer");
    require("review", "audit list", "Design audit review consumer");
    require("ship", "audit list", "Design audit Ship consumer");
    require("review", "existing audit candidate is incomplete", "strict Design audit review read");
    require("ship", "existing audit candidate is incomplete", "strict Design audit Ship read");

    require("plan-design-review", '"type":"plan-design-review"', "planning Design ledger producer");
    require("design-review", '"type":"design-review"', "full Design ledger producer");
    require("ship", '"type":"design-review-lite"', "lite Design ledger producer");
    for (const type of ["plan-design-review", "design-review", "design-review-lite"]) {
        require("ship", `\`${type}\``, "Design ledger dashboard consumer");
    }

    require("design-review", "parax-todos.ts", "Design TODO consumer");
    for (const skill of ["design-consultation", "design-shotgun", "design-html"]) {
        if (value[skill]?.includes("parax-todos.ts")) {
            problems.push(`forbidden TODO writer: ${skill}`);
        }
    }
    return problems;
}

describe("Design artifact producer and consumer matrix", () => {
    test("every metadata artifact has its required generated consumer", () => {
        expect(matrixProblems(products())).toEqual([]);
    });

    test("root DESIGN producers pass semantic data to TypeScript", () => {
        const value = products();
        for (const skill of ["design-consultation", "implement"]) {
            expect(value[skill]).toContain("<design-system-input.json>");
            expect(value[skill]).not.toContain("<staged-design-system.md>");
        }
        expect(value["design-consultation"]).toContain(
            "TypeScript renders the fixed Markdown structure",
        );
        expect(value["implement"]).toContain("TypeScript renders the fixed root nodes");
        expect(value["design-consultation"]).not.toContain("local or shared");
    });

    test("Design Run consumers use typed runtime output instead of durable JSON", () => {
        const value = products();
        for (const skill of ["design-consultation", "design-shotgun", "plan-design-review"]) {
            expect(value[skill]).toContain("parax-design.ts feedback pending");
            expect(value[skill]).toContain("parax-design.ts feedback submitted");
            expect(value[skill]).toContain("parax-design.ts approval read");
        }
        expect(value["plan-design-review"]).not.toContain(
            "Only after confirmation write `approved.json`",
        );
        expect(value["plan-design-review"]).not.toContain("read `feedback.json`");
        expect(value["plan-design-review"]).not.toContain(
            "inspect only design run directories whose `session.json`",
        );
    });

    test("Visual Comparison consumers fail closed on malformed durable evidence", () => {
        const value = products();
        expect(value["design-review"]).toContain("malformed existing artifact");
        expect(value["design-review"]).toContain("matching strict readback");
        expect(value["review"]).toContain("malformed or unreadable");
        expect(value["ship"]).toContain("malformed or unreadable");
    });

    test("the matrix guard fails when a finalized consumer disappears", () => {
        const current = products();
        const mutated = {
            ...current,
            "design-review": current["design-review"]!.replace("finalized read", "finalized inspect"),
        };
        expect(mutated["design-review"]).not.toBe(current["design-review"]);
        expect(matrixProblems(mutated)).toContain(
            "finalized comparison consumer: design-review lacks finalized read",
        );
    });
});
