/**
 * @fileoverview 验证发布前轻量设计检查的触发条件、规范读取、检查范围、发现分流、记录和三家宿主的外部检查
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {FILESYSTEM_BOUNDARY} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {genDesignReviewLite} from "../scripts/resolvers/gen-design-review-lite.ts";

const CLAUDE = genDesignReviewLite("claude");
const CODEX = genDesignReviewLite("codex");
const AGY = genDesignReviewLite("agy");

/**
 * 把连续空白换成一个空格，检查不受换行位置影响
 * @param value 生成的文字
 */
function flat(value: string): string {
    return value.replace(/\s+/g, " ");
}

/**
 * 核对静态检查和顾问选取发现前要排除的来源
 * @param text 待检查的指令
 */
function expectExemptions(text: string): void {
    const rule = flat(text.split("\n\n").find(part => part.includes("test fixtures")) ?? "");
    expect(rule).toMatch(/(?:do not report|exclude|skip).*?approv/i);
    for (const source of ["third-party", "vendor", "reset", "normalize", "test fixtures", "generated", "minified"]) {
        expect(rule).toContain(source);
    }
}

describe("genDesignReviewLite", () => {
    test("the generated Ship section has no consecutive level-two headings", () => {
        const section = readFileSync(join(import.meta.dir, "../skills/ship/sections/design-review-lite.md"), "utf8");
        expect(section).toContain("## Step 10: Design Review Lite");
        expect(section).not.toMatch(/^## [^\n]+\n\s*## /m);
    });

    test("skips diffs without frontend changes and writes nothing", () => {
        for (const output of [CLAUDE, CODEX, AGY]) {
            const text = flat(output);
            expect(text).toContain("Use Ship's existing diff and actual changed frontend paths, including untracked frontend sources");
            expect(text).toContain("Skip silently without a ledger row only if Ship found no changed frontend implementation paths");
            expect(text).toContain("If the diff is unavailable, report the error and leave this pass unrecorded");
        }
    });

    test("handles the three design system check results", () => {
        const text = flat(CLAUDE);
        expect(text).toContain("`bun \"${PARAX_ROOT}/bin/parax-design.ts\" system check`");
        expect(text).toContain("Exit zero with `status:\"missing\"`: the project has no design system; check against general design principles.");
        expect(text).toContain("Exit zero with `status:\"canonical\"`: check every item against the returned complete design system");
        expect(text).toContain("do not report anything it explicitly approves.");
        expect(text).toContain("report the original diagnostic and defer judgments that need the design system");
        expect(text).toContain("Continue independent checks, such as whether the diff removed an interaction test");
        expect(text).toContain("Do not read the returned `target` or root `DESIGN.md` directly.");
    });

    test("reads changed files in full, checks the six categories and skips the exempt sources", () => {
        const text = flat(CLAUDE);
        expect(text).toContain("Read changed frontend files in full");
        expect(text).toContain("For a deletion, review the removed content in this diff");
        expect(flat(CODEX)).toContain("Treat untracked files as additions");
        expect(text).toContain("Use the related tests as context");
        expect(text).toContain("silently skip absent optional tests");
        expect(text).toContain("If required source or a known related test cannot be read, report the original diagnostic");
        expect(flat(CODEX)).toContain("Defer only judgments and fixes that need that evidence; retain other findings and continue the independent checks");
        expect(text).toContain("Report only problems introduced or worsened by this diff");
        const categories = [...CLAUDE.matchAll(/^[1-6]\. .+(?:\n +.+)*/gm)].map(([part]) => flat(part));
        const checks = [
            [/purple/i, /violet/i, /indigo/i, /gradient/i, /blue.to.purple/i, /three.column/i, /two.line description/i, /decorative.*icon/i, /hero copy/i,
                /(?:over|more than|>)\s*60%[^.]*text containers[^.]*center/i, /(?:over|more than|>)\s*80%[^.]*border-radius[^.]*same[^.]*(?:at least|≥)\s*16px/i],
            [/body text (?:under|below) 16px/i, /(?:more than|over) 3 font families/i, /skip\w* heading levels/i, /Papyrus/, /Comic Sans/, /Lobster/, /Impact/, /Jokerman/],
            [/fixed widths?[^.]*responsive/i, /body text[^.]*(?:without a|with no) max(?:imum)?[- ]width/i, /wrapper[^.]*limit[^.]*line/i, /!important/, /overflow/, /clipping/, /fixed position/i],
            [/hover/, /focus/, /outline[^.]*replacement/i, /(?:under|below) 44px/, /loading/, /empty/, /error/, /disabled/, /validation/, /semantic/, /labels/, /focus order/, /keyboard/, /contrast/, /reduced.motion/],
            [/palette/, /fonts?[^.]*type list/i, /spacing/, /radius/, /shadow/, /motion/],
            [/remov\w* or bypass\w*/i, /visual or interaction tests/i],
        ];
        expect(categories).toHaveLength(checks.length);
        for (const [index, criteria] of checks.entries()) {
            expect(criteria.filter(rule => !rule.test(categories[index]!)), categories[index]).toEqual([]);
        }
        expectExemptions(CODEX);
    });

    test("only mechanical CSS fixes go to AUTO-FIX and verification follows existing authorization", () => {
        const text = flat(CLAUDE);
        const auto = text.split("**AUTO-FIX**:")[1]?.split("**ASK**:")[0] ?? "";
        expect(auto).toMatch(/(?:only|limited to)\b[^.]*mechanical CSS|mechanical CSS[^.]*\bonly\b/i);
        expect(auto).toMatch(/clear evidence/i);
        expect(auto).toMatch(/(?:fixed|single) remedy/i);
        expect(auto).toMatch(/no design (?:choice|judgment)/i);
        for (const example of ["`outline`", "`!important`", "16px"]) {
            expect(auto).toContain(example);
        }
        expect(text).toContain("Hand AUTO-FIX and ASK findings to Ship's unified Fix-First flow");
        expect(text).toContain("Run the verification required by each fix under the existing authorization");
    });

    test("design trade-offs and weakened test coverage go to ASK with a recommended fix", () => {
        const text = flat(CLAUDE);
        const ask = text.split("**ASK**:")[1]?.split("**Visual recommendation**:")[0] ?? "";
        expect(ask).toMatch(/remov\w* or bypass\w*[^.]*visual or interaction test/i);
        expect(ask).toMatch(/confirmed findings|findings? with evidence/i);
        expect(ask).toMatch(/design choices?/i);
        expect(text).toContain("raise each ASK finding with a recommended fix");
        expect(flat(CODEX)).toContain("show each finding with its `file:line`, the problem, and its disposition");
    });

    test("uncertain layout and tap target findings go to running-page review", () => {
        const visual = flat(CLAUDE.split("**Visual recommendation**:")[1]?.split("\n\n")[0] ?? "");
        expect(visual).toMatch(/source[^.]*unclear|source alone[^.]*suggest/i);
        expect(visual).toMatch(/icon[^.]*tap target[^.]*size/i);
        expect(visual).toContain("`/parax-design-review`");
        expect(visual).toMatch(/do not fix[^.]*automatic/i);
    });

    test("writes one branch-scoped row with findings before the external check", () => {
        const text = flat(CLAUDE);
        expect(CLAUDE).toContain("echo '{\"type\":\"design-review-lite\",\"status\":\"<clean|issues_found>\",\"frontend_files\":N,\"findings\":N,\"mechanical_issues\":N,\"unresolved_visual_recommendations\":N}' | bun \"${PARAX_ROOT}/bin/parax-review-log.ts\" write");
        expect(text).toMatch(/(?:show|report)[^.]*total[^.]*counts?[^.]*AUTO-FIX[^.]*ASK[^.]*visual recommendations/i);
        expect(text).toMatch(/`frontend_files`[^.]*changed frontend implementation files/i);
        expect(text).toContain("`findings` is the total of this static pass: AUTO-FIX, ASK, and visual recommendations all count.");
        expect(text).toMatch(/`mechanical_issues`[^.]*mechanical CSS[^.]*actually fixed[^.]*when the row is written/i);
        expect(text).toContain("With known scope and actual findings, write `issues_found` even if some checks remain open");
        expect(text).toContain("Write `clean` only when all applicable checks are complete and `findings` is zero");
        expect(text).toContain("omit the row if coverage is incomplete and there are no findings");
        expect(text).toContain("The row omits `plan`");
        expect(text).toContain("use the returned `ledgerPath` and `records`");
        expect(text).toContain("keep the findings for disposition and continue the independent design check");
        expect(text).toContain("later external findings go to the same disposition and are never written back into it.");
        expect(CLAUDE).not.toContain("\"plan\":");
        expect(CLAUDE.indexOf("parax-review-log.ts\" write")).toBeLessThan(CLAUDE.indexOf("### External design check"));
    });

    test.each([
        ["claude", "codex", CLAUDE], ["codex", "claude", CODEX], ["agy", "codex", AGY],
    ] as const)("%s runs one optional read-only check with %s after the static pass", (host, agent, output) => {
        const text = flat(output);
        expect(output).not.toMatch(/parax-codex\.ts|--agent | preflight|\$imagegen/);
        expect(output.match(/parax-agent\.ts/g)).toHaveLength(1);
        expect(output).toContain(`### External design check (${agent})`);
        expect(output).toContain("CODEX_TIMEOUT_MS=300000 bun \"${PARAX_ROOT}/bin/parax-agent.ts\" --host " + host + " run consult high <<'PARAX_DESIGN_LITE'");
        expect(text).toContain("The adapter honors `codex_reviews`. If disabled, skip the opinion and keep the static findings.");
        expect(text).toContain("Never try a third agent");
        expect(text).toContain("reasoning effort `high`");
        expect(text.includes('`web_search="cached"`')).toBe(agent === "codex");
        expect(text).toContain("Use Bash timeout 360000, above the adapter's internal 300000ms clock.");
        expect(text).toMatch(/(?:up to|at most) (?:the )?(?:five|5)\b[^.]*findings[^.]*file:line/i);
        expect(text).toContain('Only `status:"ok"` with non-empty `agent_text`');
        expect(text).toContain("report its actual reason or diagnostic and keep the static findings");
        expect(text).toContain(`Present usable output under \`${agent.toUpperCase()} (design):\`, merged with the static findings above`);
        expect(output.indexOf('parax-review-log.ts" write')).toBeLessThan(output.indexOf("### External design check"));
        expect(output.indexOf("### External design check")).toBeLessThan(output.indexOf("Hand AUTO-FIX and ASK findings"));
    });

    test.each(["claude", "codex", "agy"])("%s sends its prompt to the adapter through standard input", (host) => {
        const block = /```bash\n(CODEX_TIMEOUT_MS=300000 bun "\$\{PARAX_ROOT\}\/bin\/parax-agent\.ts" --host[\s\S]*?)```/.exec(genDesignReviewLite(host))![1]!;
        const untracked = ["src/new layout.css", "src/card\nview.css"];
        const paths = ["src/page.css", "src/deleted.css", ...untracked];
        const patch = "--- a/src/page.css\n+++ b/src/page.css\n@@ -1 +1 @@\n-p {font-size: 16px}\n+p {font-size: 12px}\n--- a/src/deleted.css\n+++ /dev/null\n@@ -1 +0,0 @@\n-button:focus {outline: solid}";
        const design = {status: "canonical", content: "# Design System — Fixture\nViolet gradients are approved for banners."};
        const input = block.replace("<Ship comparison base>", "release-base")
            .replace("<frontend paths JSON>", JSON.stringify(paths))
            .replace("<untracked frontend paths JSON>", JSON.stringify(untracked))
            .replace("<tracked frontend patch JSON>", JSON.stringify(patch))
            .replace("<design system context JSON>", JSON.stringify(design));
        const runtime = mkdtempSync(join(tmpdir(), "parax lite runtime "));
        try {
            mkdirSync(join(runtime, "bin"));
            writeFileSync(join(runtime, "bin", "parax-agent.ts"), `const input = await Bun.stdin.text();
await Bun.write(${JSON.stringify(join(runtime, "call.json"))}, JSON.stringify({args: process.argv.slice(2), input, timeout: process.env.CODEX_TIMEOUT_MS}));
`);
            const result = Bun.spawnSync(["bash", "-c", input], {
                cwd: runtime,
                env: {...process.env, PARAX_ROOT: runtime, CODEX_TIMEOUT_MS: "600000"},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            const call = JSON.parse(readFileSync(join(runtime, "call.json"), "utf8")) as {args: string[]; input: string; timeout: string};
            expect(call.args).toEqual(["--host", host, "run", "consult", "high"]);
            expect(call.input.startsWith(`${FILESYSTEM_BOUNDARY}\nComparison base:`)).toBe(true);
            expect(call.input).toContain("Comparison base: release-base");
            const lines = call.input.split("\n");
            expect(lines).toContain(`Frontend paths: ${JSON.stringify(paths)}`);
            expect(lines).toContain(`Untracked frontend paths: ${JSON.stringify(untracked)}`);
            if (host === "codex") {
                expect(lines).toContain(`Tracked frontend patch: ${JSON.stringify(patch)}`);
            } else {
                expect(call.input).not.toContain("Tracked frontend patch:");
            }
            const limit = call.input.search(/(?:up to|at most) (?:the )?(?:five|5)\b[^.]*findings/i);
            expect(limit).toBeGreaterThan(0);
            const beforeLimit = flat(call.input.slice(0, limit));
            expect(beforeLimit).toContain("Limit findings to problems introduced or worsened by this diff");
            expect(lines).toContain(`Design system: ${JSON.stringify(design)}`);
            expect(beforeLimit).toMatch(/missing[^.]*general principles/i);
            expect(beforeLimit).toMatch(/failed[^.]*defer only[^.]*depend/i);
            expectExemptions(call.input.slice(0, limit));
            expect(call.input).toContain("For a deletion, review the removed content in this diff");
            expect(call.input).toContain("Treat untracked files as additions");
            expect(call.input).toContain("Judge the first check on the first screen");
            expect(call.input).toContain("If a required read fails, report the original diagnostic and name the affected checks. Leave only those unanswered and answer the rest with YES or NO.");
            expect(call.input).toContain("Use readable evidence for hard rejections and findings.");
            for (const check of [
                "1. Is the application, service, or screen purpose immediately recognizable?",
                "2. Is there one strong visual anchor?",
                "3. Can the page be understood by scanning headlines alone?",
                "4. Does each section have one job?",
                "5. Is every card necessary?",
                "6. Does motion improve hierarchy or atmosphere?",
                "7. Would the design still feel premium with all decorative shadows removed?",
            ]) {
                expect(call.input).toContain(check);
            }
            for (const rejection of ["a generic SaaS card-grid first screen", "beautiful imagery with weak identity", "a strong headline without a clear action", "busy imagery behind text", "sections repeating the same mood or promotional claim", "a carousel without a narrative purpose", "app UI that stacks cards instead of providing a layout"]) {
                expect(call.input).toContain(rejection);
            }
            expect(call.input).toContain("each citing file:line.");
            expect(call.timeout).toBe("300000");
        } finally {
            rmSync(runtime, {recursive: true, force: true});
        }
    });
});
