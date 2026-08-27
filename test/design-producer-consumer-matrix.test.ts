// Tier: gate · Cost: free · Method: generated-product producer/consumer matrix with a mutation guard.
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

function effectiveSkill(skill: string): string {
    const root = join(ROOT, "skills", skill);
    const files: string[] = [];
    const walk = (dir: string): void => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) walk(path);
            else if (path.endsWith(".md") && !path.endsWith(".tmpl")) files.push(path);
        }
    };
    walk(root);
    return files.sort().map((path) => readFileSync(path, "utf8")).join("\n");
}

type Products = Record<string, string>;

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

function matrixProblems(value: Products): string[] {
    const problems: string[] = [];
    const require = (skill: string, marker: string, label: string): void => {
        if (!value[skill]?.includes(marker)) problems.push(`${label}: ${skill} lacks ${marker}`);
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
        if (value[skill]?.includes("parax-todos.ts")) problems.push(`forbidden TODO writer: ${skill}`);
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
