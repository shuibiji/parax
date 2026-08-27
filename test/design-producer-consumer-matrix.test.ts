/**
 * @fileoverview 验证 Design 产物在生成 Skill 之间的生产与消费矩阵
 *
 * Tier: gate · Cost: free · Method: generated-product producer/consumer matrix with a mutation guard.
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

    require("design-consultation", "parax-design.ts system write", "configured DESIGN producer");
    for (const skill of ["plan-design-review", "design-shotgun", "design-html", "design-review"]) {
        require(skill, "parax-design.ts system check", "configured DESIGN consumer");
    }
    require("implement", "parax-design.ts system write", "approved Plan DESIGN materializer");
    require("ship", "parax-design.ts system check", "static Design review consumer");

    require("design-consultation", "design-proposal-replace", "Plan DESIGN proposal producer");
    require("plan-design-review", "design-proposal-read", "Plan DESIGN review consumer");
    require("implement", "design-proposal-read", "Plan DESIGN implementation consumer");

    require("design-consultation", "taste show", "Taste consultation consumer");
    require("design-shotgun", "taste show", "Taste shotgun consumer");

    require("design-html", "finalized write", "finalized prototype producer");
    require("design-html", "finalized read", "finalized evolve consumer");
    require("implement", "finalized read", "finalized implementation consumer");
    require("implement", "finalized dependencies", "framework dependency consumer");
    require("design-review", "finalized read", "finalized comparison consumer");

    require("design-review", "audit finalize", "Design audit producer");
    require("plan-case", "parax-visual-target", "CASE visual target producer");
    for (const action of ["init", "compare", "finalize"]) {
        require("design-review", `parax-visual-compare.ts ${action}`, "visual comparison producer");
    }
    require("review", "parax-visual-compare.ts check-current", "current visual review consumer");
    require("ship", "parax-visual-compare.ts check-current", "current visual Ship consumer");
    require("review", "audit list", "Design audit review consumer");
    require("ship", "audit list", "Design audit Ship consumer");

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
