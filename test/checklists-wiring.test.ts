/**
 * @fileoverview 验证共享技术材料的三宿主入口与固定路径
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE_PATH = join(ROOT, "skills/checklists/SKILL.md.tmpl");
const template = readFileSync(TEMPLATE_PATH, "utf8");
const codex = buildExternalSkill(getHostConfig("codex"), "checklists", TEMPLATE_PATH, ROOT);
const agy = buildExternalSkill(getHostConfig("agy"), "checklists", TEMPLATE_PATH, ROOT);
const MATERIALS = [
    "api-contract.md", "correctness.md", "data-migration.md", "engineering.md",
    "gap-sweep.md", "maintainability.md", "performance.md", "security.md",
    "simplification.md", "testing.md",
];
const outputs = [
    {
        host: "claude",
        body: readFileSync(join(ROOT, "skills/checklists/SKILL.md"), "utf8"),
        name: "checklists",
        root: "${PARAX_ROOT}",
        call: "/parax:",
    },
    {
        host: "codex",
        body: codex.files.find((file) => file.rel === ".agents/skills/parax-checklists/SKILL.md")!.content,
        name: "parax-checklists",
        root: "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}",
        call: "$parax-",
    },
    {
        host: "agy",
        body: agy.files.find((file) => file.rel === ".gemini/config/plugins/parax/skills/parax-checklists/SKILL.md")!.content,
        name: "parax-checklists",
        root: "${PARAX_ROOT:-$HOME/.parax/runtimes/agy}",
        call: "/parax-",
    },
];

describe("Checklists generated wiring", () => {
    test("uses only the checklist selection placeholder and declares Bash and Read", () => {
        expect(template.match(/\{\{[A-Z_]+\}\}/g)).toEqual(["{{CHECKLIST_SELECTION}}"]);
        expect(template.match(/^  - \w+$/gm)).toEqual(["  - Bash", "  - Read"]);
    });

    test("ships exactly eight shared and two review materials", () => {
        expect(readdirSync(join(ROOT, "skills/checklists/references")).sort()).toEqual(MATERIALS);
        for (const material of MATERIALS) {
            expect(readFileSync(join(ROOT, "skills/checklists/references", material), "utf8").trim())
                .not.toBe("");
        }
    });

    for (const output of outputs) {
        test(`${output.host} rewrites the entry, consumers, and runtime material paths`, () => {
            expect(output.body).toContain(`name: ${output.name}\n`);
            for (const consumer of ["implement", "qa", "review", "ship", "tdd"]) {
                expect(output.body).toMatch(new RegExp(`${output.call.replace("$", "\\$")}${consumer}(?![\\w-])`));
            }
            expect(output.body).toContain(`\`${output.root}/skills/checklists/\``);
            for (const material of ["simplification.md", "gap-sweep.md"]) {
                expect(output.body).toContain(`\`${output.root}/skills/checklists/references/${material}\``);
            }
            expect(output.body).toContain("Read each selected material in full before applying it.");
            expect(output.body).not.toContain("{{");
            expect(getHostConfig(output.host).runtimeRoot.globalSymlinks).toContain("skills");
        });
    }

    test("Codex metadata invokes the generated Checklists entry", () => {
        const metadata = codex.files.find((file) => file.rel.endsWith("/agents/openai.yaml"));
        expect(metadata?.content).toContain("Use $parax-checklists for this task.");
    });
});
