/**
 * @fileoverview 验证发布前轻量设计检查的触发条件、规范读取、检查范围、发现分流、记录和 Codex 检查
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genDesignReviewLite} from "../scripts/resolvers/gen-design-review-lite.ts";

const CLAUDE = genDesignReviewLite("claude");
const CODEX = genDesignReviewLite("codex");

/**
 * 把连续空白换成一个空格，检查不受换行位置影响
 * @param value 生成的文字
 */
function flat(value: string): string {
    return value.replace(/\s+/g, " ");
}

describe("genDesignReviewLite", () => {
    test("skips diffs without frontend changes and writes nothing", () => {
        for (const output of [CLAUDE, CODEX]) {
            expect(flat(output)).toContain("A diff with only backend code, docs, tests, or generated metadata skips it and writes no ledger row.");
        }
    });

    test("handles the three design system check results", () => {
        const text = flat(CLAUDE);
        expect(text).toContain("`bun \"${PARAX_ROOT}/bin/parax-design.ts\" system check`");
        expect(text).toContain("Exit zero with `status:\"missing\"`: the project has no design system; check against general design principles.");
        expect(text).toContain("Exit zero with `status:\"canonical\"`: check every item against the returned complete design system");
        expect(text).toContain("do not report anything it explicitly approves.");
        expect(text).toContain("Any nonzero exit: the root design system is malformed or unreadable. STOP; do not treat it as absent.");
        expect(text).toContain("Do not read the returned `target` or root `DESIGN.md` directly.");
    });

    test("reads changed files in full, checks the six categories and skips the exempt sources", () => {
        const text = flat(CLAUDE);
        expect(text).toContain("Read each changed frontend file in full, not just the diff hunks, together with the related tests.");
        for (const category of [
            "1. Formulaic design: purple-to-blue gradients, three columns of colored circle icon plus title plus two-line description, decorative colored circle icons, nearly everything centered, one large border radius on every element, and generic hero copy.",
            "2. Typography: body text under 16px, more than 3 font families added by the change, skipped heading levels, and blacklisted fonts (Papyrus, Comic Sans, Lobster, Impact, Jokerman).",
            "3. Spacing and layout: spacing that breaks the values DESIGN.md defines, fixed widths without responsive handling, body text containers without a max width, new `!important`, overflow and clipping, and fixed positioning.",
            "4. Interaction, states, and accessibility: interactive elements missing hover or focus states, `outline` removed without a replacement focus style, tap targets under 44px; loading, empty, error, disabled, and validation states the diff changed; semantic structure, labels, focus order, keyboard reachability, obvious contrast problems, and whether the page responds to a reduced-motion preference.",
            "5. Drift from DESIGN.md, when it exists: colors outside the palette, fonts outside the type list, spacing outside the agreed values, and unconfirmed changes to fonts, colors, spacing, radius, shadow, or motion.",
            "6. Whether the diff removes or bypasses existing visual or interaction tests.",
        ]) {
            expect(text).toContain(category);
        }
        expect(text).toContain("Do not report patterns DESIGN.md explicitly approves, third-party or vendor styles, CSS reset or normalize files, test fixtures, or generated or minified styles.");
    });

    test("mechanical defects go to Fix-First as AUTO-FIX and rerun the affected free tests", () => {
        const text = flat(CLAUDE);
        expect(text).toContain("**AUTO-FIX**: a mechanical defect that needs no design choice, can be judged with certainty, and has a fixed remedy, such as `outline` removed without a replacement focus style, a new `!important`, or body text under 16px.");
        expect(text).toContain("it fixes AUTO-FIX findings automatically and reruns the affected free tests");
    });

    test("design trade-offs go to Fix-First as ASK with a recommended fix", () => {
        const text = flat(CLAUDE);
        expect(text).toContain("**ASK**: a finding with evidence whose fix needs a design choice");
        expect(text).toContain("raises each ASK finding as a decision for the user with a recommended fix.");
    });

    test("visual intent guesses only name the location and recommend a running-page review", () => {
        expect(flat(CLAUDE)).toContain("**Visual recommendation**: anything that can only guess at visual intent. Name the location and recommend `/parax-design-review` against the running page; do not fix it automatically.");
    });

    test("writes one branch-scoped row with findings before the Codex check", () => {
        const text = flat(CLAUDE);
        expect(CLAUDE).toContain("echo '{\"type\":\"design-review-lite\",\"status\":\"<clean|issues_found>\",\"frontend_files\":N,\"findings\":N,\"mechanical_issues\":N,\"unresolved_visual_recommendations\":N}' | bun \"${PARAX_ROOT}/bin/parax-review-log.ts\" write");
        expect(text).toContain("`findings` is the total of this static pass: AUTO-FIX, ASK, and visual recommendations all count.");
        expect(text).toContain("`mechanical_issues` is the number of mechanical defects actually fixed when the row is written");
        expect(text).toContain("`status` is `clean` only when `findings` is 0, otherwise `issues_found`. The row omits `plan`.");
        expect(text).toContain("later Codex findings go to the same disposition and are never written back into it.");
        expect(CLAUDE).not.toContain("\"plan\":");
        expect(CLAUDE.indexOf("parax-review-log.ts\" write")).toBeLessThan(CLAUDE.indexOf("### Codex design check"));
    });

    test("Claude runs one non-blocking read-only Codex check through the adapter and Codex hosts get none", () => {
        const text = flat(CLAUDE);
        expect(CLAUDE).toContain("bun \"${PARAX_ROOT}/bin/parax-codex.ts\" probe");
        expect(CLAUDE).toContain("CODEX_TIMEOUT_MS=300000 bun \"${PARAX_ROOT}/bin/parax-codex.ts\" run consult high <<'PARAX_DESIGN_LITE'");
        expect(text).toContain("uses reasoning effort `high` and `web_search=\"cached\"`");
        expect(text).toContain("Use Bash timeout 360000, above the adapter's internal 300000ms clock.");
        expect(text).toContain("Then give at most the 5 most important design findings, each citing file:line.");
        expect(text).toContain("Auth failure, timeout, empty output, or any other error never blocks Ship: note it briefly and continue.");
        expect(text).toContain("Present usable output under `CODEX (design):`, merged with the static findings above");
        expect(CODEX).not.toContain("parax-codex.ts");
        expect(CODEX).not.toContain("### Codex design check");
    });

    test("the Codex prompt uses the Plan Design Review litmus checks and hard rejections", () => {
        for (const check of [
            "1. Is the application, service, or screen purpose immediately recognizable?",
            "2. Is there one strong visual anchor?",
            "3. Can the page be understood by scanning headlines alone?",
            "4. Does each section have one job?",
            "5. Is every card necessary?",
            "6. Does motion improve hierarchy or atmosphere?",
            "7. Would the design still feel premium with all decorative shadows removed?",
        ]) {
            expect(CLAUDE).toContain(check);
        }
        for (const rejection of ["a generic SaaS card-grid first screen", "beautiful imagery with weak identity", "a strong headline without a clear action", "busy imagery behind text", "sections repeating the same mood or promotional claim", "a carousel without a narrative purpose", "app UI that stacks cards instead of providing a layout"]) {
            expect(CLAUDE).toContain(rejection);
        }
    });

    test("the generated Codex check sends its prompt to the adapter through standard input", () => {
        const block = /```bash\n(CODEX_TIMEOUT_MS=300000 bun "\$\{PARAX_ROOT\}\/bin\/parax-codex\.ts" run[\s\S]*?)```/.exec(CLAUDE)![1]!;
        const runtime = mkdtempSync(join(tmpdir(), "parax lite runtime "));
        try {
            mkdirSync(join(runtime, "bin"));
            writeFileSync(join(runtime, "bin", "parax-codex.ts"), `const input = await Bun.stdin.text();
await Bun.write(${JSON.stringify(join(runtime, "call.json"))}, JSON.stringify({args: process.argv.slice(2), input, timeout: process.env.CODEX_TIMEOUT_MS}));
`);
            const result = Bun.spawnSync(["bash", "-c", block], {
                cwd: runtime,
                env: {...process.env, PARAX_ROOT: runtime, CODEX_TIMEOUT_MS: "600000"},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            const call = JSON.parse(readFileSync(join(runtime, "call.json"), "utf8")) as {args: string[]; input: string; timeout: string};
            expect(call.args).toEqual(["run", "consult", "high"]);
            expect(call.input).toContain("Review the git diff on this branch for design quality.");
            expect(call.input).toContain("7. Would the design still feel premium with all decorative shadows removed?");
            expect(call.input).toContain("each citing file:line.");
            expect(call.timeout).toBe("300000");
        } finally {
            rmSync(runtime, {recursive: true, force: true});
        }
    });
});
