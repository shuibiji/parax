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
            } else if (path.endsWith(".md")) {
                files.push(path);
            }
        }
    };
    walk(root);
    return files.sort().map((path) => readFileSync(path, "utf8")).join("\n").replace(/(\/bin\/parax-[\w-]+\.ts)"/g, "$1");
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
        "plan-case-review",
        "implement",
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
    require("design-consultation", "<managed-design-system-input.json>", "root DESIGN semantic input");
    require("design-consultation", "complete `content` with the approved preview", "root DESIGN complete readback");
    require("design-consultation", "replace-design-proposal", "Plan DESIGN proposal producer");
    if (value["design-consultation"]?.includes("local or shared")) {
        problems.push("design-consultation offers a storage choice");
    }
    for (const skill of ["design-html", "design-review"]) {
        require(skill, "<managed-system-input.json>", "root DESIGN semantic input");
    }
    require("design-html", "parax-design.ts system write", "approved page DESIGN export");
    for (const skill of ["design-consultation", "design-html", "design-review"]) {
        if (!/TypeScript renders the\s+fixed Markdown structure/.test(value[skill]!)) {
            problems.push(`root DESIGN renderer: ${skill} lacks the fixed structure`);
        }
    }
    for (const skill of ["design-shotgun", "design-html", "design-review"]) {
        require(skill, "parax-design.ts system check", "root DESIGN consumer");
        require(skill, "Do not read root `DESIGN.md` directly", "strict root DESIGN consumer");
    }
    require("implement", "parax-design.ts system check", "root DESIGN implementation reader");
    require("implement", "Do not create or overwrite root `DESIGN.md`", "read-only DESIGN implementation");
    if (value.implement?.includes("parax-design.ts system write")) {
        problems.push("implement writes root DESIGN.md");
    }
    require("ship", "parax-design.ts system check", "static Design review consumer");
    require(
        "ship",
        "Do not read the returned `target` or root `DESIGN.md` directly",
        "strict static Design consumer",
    );

    require("plan-design-review", "parax-plan.ts read-revision", "Plan DESIGN review consumer");
    require("plan-design-review", "parax-design.ts system check", "root DESIGN audit consumer");
    require("implement", "PLAN_SNAPSHOT.proposedDesign", "Plan DESIGN implementation consumer");

    require("design-consultation", "taste show", "Taste consultation consumer");
    require("design-shotgun", "taste show", "Taste shotgun consumer");

    for (const skill of ["design-consultation", "design-shotgun", "plan-design-review"]) {
        require(skill, "parax-design.ts imagegen", "Design image producer");
        require(skill, "parax-design.ts compare", "Design Board producer");
        require(skill, "--serve", "Design Board publication consumer");
        require(skill, "parax-design.ts board reload", "Design Board reload consumer");
        require(skill, "parax-design.ts feedback read", "current Board feedback consumer");
        require(skill, "parax-design.ts approval write", "Design approval producer");
        require(skill, "parax-design.ts approval read", "Design approval consumer");
        require(skill, "Only then remove `DESIGN_APPROVAL_INPUT`", "approval cleanup order");
        require(skill, "Report changed paths and the first unfinished step on failure", "Design failure boundary");
    }
    require("design-html", "parax-design.ts finalized list", "finalized candidate consumer");
    require("implement", "For an explicitly selected independent Shotgun PNG, read its exact path", "approved image consumer");

    require("design-html", "finalized read", "finalized evolve consumer");
    require("design-html", "source_mockup", "finalized semantic input");
    require("design-html", "ten metadata fields and full `content`", "finalized complete readback");
    require("implement", "finalized read", "finalized implementation consumer");
    require("implement", "parax-pretext-install.ts install", "framework dependency consumer");
    require("design-review", "finalized read", "finalized comparison consumer");

    require("plan-case-review", "parax-visual-target", "CASE visual target producer");
    if (value["design-review"]?.includes("parax-visual-compare.ts")) {
        problems.push("design CASE comparison still wired into design-review");
    }
    require("plan-design-review", "write-plan-design-review", "planning Design ledger producer");
    if (value["design-review"]?.includes('"type":"design-review"')) {
        problems.push("design-review still writes a full summary ledger");
    }
    require("ship", '"type":"design-review-lite"', "lite Design ledger producer");
    if (value.ship?.includes("Page Design Review")) {
        problems.push("Ship consumes an unwritten page audit record");
    }
    for (const type of ["plan-design-review", "design-review-lite"]) {
        require("ship", `\`${type}\``, "Design ledger dashboard consumer");
    }

    require("design-review", "Only after both report and index are confirmed", "Design TODO handoff");
    for (const action of ["check", "add", "annotate-fixed"]) {
        require("design-review", `parax-todos.ts ${action}`, "existing Design TODO consumer");
    }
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
});
