/**
 * @fileoverview 验证 TDD 的宿主入口、规则引用和测试材料接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE_PATH = join(ROOT, "skills/tdd/SKILL.md.tmpl");
const template = readFileSync(TEMPLATE_PATH, "utf8");
const codex = buildExternalSkill(getHostConfig("codex"), "tdd", TEMPLATE_PATH, ROOT);
const outputs = [
    {
        host: "claude",
        body: readFileSync(join(ROOT, "skills/tdd/SKILL.md"), "utf8"),
        name: "tdd",
        invocation: "/parax:implement",
        guidance: "${PARAX_ROOT}/skills/tdd/writing-good-tests.md",
        projectInstructions: "CLAUDE.md",
    },
    {
        host: "codex",
        body: codex.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content,
        name: "parax-tdd",
        invocation: "$parax-implement",
        guidance: "${PARAX_ROOT:-$HOME/.codex/parax}/skills/tdd/writing-good-tests.md",
        projectInstructions: "AGENTS.md",
    },
];

describe("TDD generated wiring", () => {
    test("uses one natural-expression placeholder and declares Bash and Read", () => {
        expect(template.match(/\{\{[A-Z_]+\}\}/g)).toEqual(["{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}"]);
        expect(template.match(/^  - \w+$/gm)).toEqual(["  - Bash", "  - Read"]);
    });

    for (const output of outputs) {
        test(`${output.host} rewrites the entry and implementation recommendation`, () => {
            expect(output.body).toContain(`name: ${output.name}\n`);
            const calls = output.body.match(/(?:\/parax[-:]|\$parax-)implement\b/g);
            expect(calls).not.toBeNull();
            expect(calls!.every((call) => call === output.invocation)).toBe(true);
            expect(output.body).not.toContain("{{");
        });

        test(`${output.host} links test guidance through the runtime assets`, () => {
            expect(output.body).toContain(`\`${output.guidance}\``);
            expect(output.body).toContain(`\`${output.projectInstructions}\``);
            expect(getHostConfig(output.host).runtimeRoot.globalSymlinks).toContain("skills");
            expect(readFileSync(join(ROOT, "skills/tdd/writing-good-tests.md"), "utf8").trim().length)
                .toBeGreaterThan(0);
        });
    }

    test("Codex metadata invokes the generated TDD skill", () => {
        const metadata = codex.files.find((file) => file.rel.endsWith("/agents/openai.yaml"));
        expect(metadata?.content).toContain("Use $parax-tdd for this task.");
    });

    test("the real consumer fixture includes the referenced quality material", () => {
        const fx = setupSkillFixture({repoRoot: ROOT, skillName: "tdd"});
        try {
            expect(readFileSync(join(fx.root, "skills/tdd/writing-good-tests.md"), "utf8"))
                .toBe(readFileSync(join(ROOT, "skills/tdd/writing-good-tests.md"), "utf8"));
        } finally {
            fx.cleanup();
        }
    });
});
