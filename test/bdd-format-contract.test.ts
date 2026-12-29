/**
 * @fileoverview 验证 BDD 规则、宿主生成接线和正式用例正文格式
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import {checkCaseShape} from "../lib/services/case-shape.ts";

const REPO = join(import.meta.dir, "..");
const TEMPLATE_PATH = join(REPO, "skills/bdd/SKILL.md.tmpl");
const TEMPLATE = readFileSync(TEMPLATE_PATH, "utf8");
const DOCUMENTS = [
    {host: "claude", self: "/parax:bdd", command: "/parax:plan-case-review", text: readFileSync(join(REPO, "skills/bdd/SKILL.md"), "utf8")},
    {host: "codex", self: "$parax-bdd", command: "$parax-plan-case-review", text: buildExternalSkill(getHostConfig("codex"), "bdd", TEMPLATE_PATH, REPO).files[0]!.content},
];

/**
 * 提取 BDD 正文格式一节
 * @param text 完整 Skill 正文
 */
function bodyFormat(text: string): string {
    const heading = "\n## Case Body Format\n";
    const start = text.indexOf(heading);
    if (start < 0) {
        throw new Error("Case Body Format section is missing");
    }
    const body = text.slice(start + heading.length);
    const end = body.indexOf("\n## ");
    return (end < 0 ? body : body.slice(0, end)).replace(/\s+/g, " ");
}

describe("BDD shared wiring", () => {
    test("rewrites every Claude invocation in discovery metadata", () => {
        const text = DOCUMENTS[0]!.text;
        const header = Bun.YAML.parse(text.slice(4, text.indexOf("\n---\n", 4))) as Record<string, unknown>;
        const calls = String(header.when_to_use).match(/\/parax[-:][a-z-]+/g) ?? [];
        expect(calls).toContain("/parax:plan-case-review");
        expect(calls).toContain("/parax:bdd");
        expect(calls.filter((name) => name.startsWith("/parax-"))).toEqual([]);
    });

    test("uses no placeholders or preamble", () => {
        expect(TEMPLATE.match(/\{\{[^}]+\}\}/g)).toBeNull();
        const header = Bun.YAML.parse(TEMPLATE.slice(4, TEMPLATE.indexOf("\n---\n", 4))) as Record<string, unknown>;
        expect(header.name).toBe("bdd");
        expect(header["allowed-tools"]).toEqual(["Read"]);
        expect(String(header.description)).toContain("plan-case-review");
        expect(String(header.when_to_use)).toContain("/parax-plan-case-review");
        expect(TEMPLATE).not.toContain("/parax:");
        for (const {text} of DOCUMENTS) {
            expect(text).not.toContain("{{");
        }
    });
});

for (const {host, self, command, text} of DOCUMENTS) {
    describe(`${host} BDD rules`, () => {
        const prose = text.slice(text.indexOf("\n---\n", 4) + 5).replace(/\s+/g, " ");

        test("direct opening explains the reference and recommends Plan Case Review before stopping", () => {
            expect(prose).toContain(`If the user opens \`${self}\` directly`);
            expect(prose).toContain(`recommend \`${command}\`, then stop`);
            expect(prose).toContain("Reply only with that explanation and recommendation");
        });
    });

    describe(`${host} BDD body format`, () => {
        const body = bodyFormat(text);

        test("uses the host runtime for CASE validation", () => {
            const runtime = host === "codex" ? "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}" : "${PARAX_ROOT}";
            expect(body).toContain(`bun "${runtime}/bin/parax-case-validate.ts" <plan-or-case-body.md>`);
        });

        test.each(["runtime", "runtime with spaces"])("executes validation from %s", (directory) => {
            const fixture = mkdtempSync(join(tmpdir(), "parax-bdd-command-"));
            try {
                const runtime = join(fixture, directory);
                symlinkSync(REPO, runtime, process.platform === "win32" ? "junction" : "dir");
                const caseFile = join(fixture, "case-body.md");
                writeFileSync(caseFile, "### S1: Returns the saved value\nGiven a saved value exists\nWhen the value is requested\nThen the saved value is returned\n");
                const env = {
                    PATH: process.env.PATH,
                    HOME: fixture,
                    TMPDIR: fixture,
                    PARAX_ROOT: runtime,
                    CASE_FILE: caseFile,
                };
                const instruction = body.match(/`(bun [^`]*parax-case-validate\.ts"? <plan-or-case-body\.md>)`/)?.[1];
                expect(instruction).toBeDefined();
                const result = spawnSync("bash", ["-c", instruction!.replace("<plan-or-case-body.md>", '"$CASE_FILE"')], {
                    cwd: fixture,
                    env,
                    encoding: "utf8",
                    timeout: 10_000,
                });
                expect(result.status, result.stderr).toBe(0);
                expect(result.stdout.trim()).toBe("VALID_CASE");
            } finally {
                rmSync(fixture, {recursive: true, force: true});
            }
        });
    });
}

describe("production case-shape validator", () => {
    const ok = [
        "### S1: Display the saved address\nGiven an address is saved\nWhen the address book opens\nThen the saved address is visible\n",
        "### S1: 一个\nGiven a\nWhen b\nThen c\n\n### S2: 两个\nGiven d\nWhen e\nThen f\n",
        "### S1: x\n**Given** a\n**When** b\n**Then** c\n",
    ];
    for (const [i, body] of ok.entries()) {
        test(`accepts valid form ${i + 1}`, () => {
            expect(checkCaseShape(body)).toEqual([]);
        });
    }

    test("accepts continuations, a data table and Examples within a flat scenario", () => {
        const body = `### S1: Count matching colors
Given the palette contains these colors:
| color-name |
| red        |
| blue       |
And the palette is open
When the user filters by "<color>"
Then the count is <count>
But the palette size stays at 2
Examples:
| color | count |
| red   | 1     |
| green | 0     |`;
        expect(checkCaseShape(body)).toEqual([]);
    });

    test("accepts CRLF scenarios with fenced examples", () => {
        const body = ["### S1: Render a sample", "Given this sample", "```gherkin", "### S9: Example", "Then example", "```", "When it renders", "Then the heading remains"].join("\r\n");
        expect(checkCaseShape(body)).toEqual([]);
    });

    test("rejects noncanonical identities, gaps, and repeated phases", () => {
        const invalid = [
            ["### Missing ID\nGiven a\nWhen b\nThen c", "### Missing ID", "Scenario heading must use `### S<n>: <title>`"],
            ["### S1: x\nGiven a\nWhen b\nThen c\n\n### S3: y\nGiven d\nWhen e\nThen f", "### S3: y", "Scenario IDs must be contiguous from S1; expected S2"],
        ] as const;
        for (const [body, block, problem] of invalid) {
            expect(checkCaseShape(body)).toEqual([{block, problem}]);
        }
        for (const phase of ["Given", "When", "Then"]) {
            const body = "### S1: x\nGiven a\nWhen b\nThen c".replace(`${phase} `, `${phase} extra\n${phase} `);
            expect(checkCaseShape(body)).toEqual([{block: "### S1: x", problem: `${phase} appears more than once`}]);
        }
    });

    test("rejects split Given When Then keywords across incomplete scenarios", () => {
        const body = "### S1: Only Given\nGiven a user\n\n### S2: Only When\nWhen they click\n\n### S3: Only Then\nThen a receipt appears\n";
        expect(checkCaseShape(body)).toEqual([
            {block: "### S1: Only Given", problem: "Missing When / Then"},
            {block: "### S2: Only When", problem: "Missing Given / Then"},
            {block: "### S3: Only Then", problem: "Missing Given / When"},
        ]);
    });

    test("rejects second-level grouping before the scenarios", () => {
        const body = "## Group A\n### S1: x\nGiven a\nWhen b\nThen c\n";
        expect(checkCaseShape(body)).toEqual([
            {block: null, problem: "Unexpected `##` group; the case contract requires a flat sequence: ## Group A"},
            {block: null, problem: "CASE body must start with the first scenario block"},
        ]);
    });

    test("rejects out-of-order stages within a block", () => {
        const problems = checkCaseShape("### S1: x\nThen c\nGiven a\nWhen b\n");
        expect(problems).toEqual([{block: "### S1: x", problem: "Given / When / Then out of order: Then → Given → When"}]);
    });

    test("rejects files without scenario blocks", () => {
        expect(checkCaseShape("# Title\n\nSome prose.\n")).toEqual([
            {block: null, problem: "Unexpected `#` group; the case contract requires a flat sequence: # Title"},
            {block: null, problem: "No `### S<n>:` scenario blocks found"},
        ]);
    });

    test("ignores headings inside Markdown fences", () => {
        const body = "### S1: x\nGiven a\nWhen b\nThen c\n\n```markdown\n## Group\n### S9: Example\n```\n";
        expect(checkCaseShape(body)).toEqual([]);
    });

    test("ignores headings inside Gherkin doc strings", () => {
        const body = '### S1: Render an email\nGiven a template:\n"""\n### Heading in the payload\nDear user,\n"""\nWhen it renders\nThen the heading survives\n';
        expect(checkCaseShape(body)).toEqual([]);
    });

    test("ignores example steps inside inert regions", () => {
        for (const [open, close] of [["```gherkin", "```"], ['"""', '"""']]) {
            const body = `### S1: Example only\n${open}\nGiven a\nWhen b\nThen c\n${close}\n`;
            expect(checkCaseShape(body)).toEqual([{block: "### S1: Example only", problem: "Missing Given / When / Then"}]);
        }
    });

    test("does not count keyword names in prose as scenario steps", () => {
        const body = "### S1: Read a note\nGiven a note\nWhen it opens\nGiven/When/Then are step names\nThen/Else are example labels\n";
        expect(checkCaseShape(body)).toEqual([{block: "### S1: Read a note", problem: "Missing Then"}]);
    });

    test("rejects an Independent Review Evidence subsection between scenarios", () => {
        const body = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Independent Review Evidence\n\n- a\n\n### S2: y\nGiven d\nWhen e\nThen f\n";
        expect(checkCaseShape(body)).toEqual([
            {block: null, problem: "Unexpected `##` group; the case contract requires a flat sequence: ## Independent Review Evidence"},
        ]);
    });

    test.each(["#", "##", "####"])("does not let a %s review record complete an incomplete scenario", (level) => {
        const body = `### S1: Only Given and When\nGiven a\nWhen b\n\n${level} Independent Review Evidence\n\nThen this is a review note\n`;
        const problems = checkCaseShape(body);
        expect(problems).toEqual([
            {block: null, problem: `Unexpected \`${level}\` group; the case contract requires a flat sequence: ${level} Independent Review Evidence`},
            {block: "### S1: Only Given and When", problem: "Missing Then"},
        ]);
    });
});
