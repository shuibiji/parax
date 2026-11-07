/**
 * @fileoverview 验证运行页面评审规则的模式、真实证据和报告写入，并真跑生成的截图命令
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genDesignReviewPolicy} from "../scripts/resolvers/gen-design-review-policy.ts";
import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

describe("gen-design-review-policy", () => {
    test("verifies actual target and after images in the existing finding", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain('parax-design.ts" verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"');
        expect(output).toContain("score is at least 70 and there is no high-severity difference");
        expect(output).toContain("`pass:false` means a mismatch");
        expect(output).toContain("invalid response means unverified");
        expect(output).toContain("original finding's\nFix Result");
        expect(output).toContain("No target means no mandatory comparison");
    });


    test("reads the regression baseline after this round's grades and before saving this round's baseline", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output.indexOf('audit baseline-read "<selected-old-baseline.json>"')).toBeGreaterThan(output.indexOf("audit report-section"));
        const commands = [
            'audit report-scores "<report-path>" baseline "<scores-input.json>"',
            'audit baseline-read "<selected-old-baseline.json>"',
            'audit baseline-write "<report-path>"',
            'verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"',
            'audit report-scores "<report-path>" final "<final-scores-input.json>"',
            'audit report-finalize "<report-path>"',
            'audit report-read "<report-path>"',
        ];
        const positions = commands.map((command) => output.indexOf(command));
        expect(positions.every((position) => position >= 0)).toBe(true);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        expect(output.replace(/\s+/g, " ")).toContain("For Regression, and in any other mode when this project already has an earlier baseline for the same URL, once this round's audit and baseline grades are complete");
        expect(output.replace(/\s+/g, " ")).toContain("a baseline for another URL is not comparable");
        expect(output.replace(/\s+/g, " ")).toContain("Compare category grade changes, new findings, and resolved findings");
        expect(output.replace(/\s+/g, " ")).toContain("the writer preserves the Phase 6 columns");
    });
    test("keeps selected references and source authorization distinct", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain("Read only references the user actually selects");
        expect(output).toContain("not an approved image or a substitute for the running page");
        expect(output).toContain('parax-design.ts" finalized read "<exact-design-dir>"');
        expect(output).toContain("Source fixes require a clean worktree and separate authorization");
        expect(output).toContain("report-only\nskips source, test, CI and documentation writes");
        expect(output).toContain("never create it just for this Review");
    });
    test("captures each page at the three contract viewports", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain("for DESIGN_AUDIT_VIEWPORT in 375x812 768x1024 1280x720");
        expect(output).toContain("\"<report-dir>/screenshots/<unique-report-page-state>-${DESIGN_AUDIT_WIDTH}x${DESIGN_AUDIT_HEIGHT}.png\"");
    });

    test.each([
        ["", 0, ["goto", "viewport 375 812", "screenshot --full-page", "viewport 768 1024", "screenshot --full-page", "viewport 1280 720", "screenshot --full-page", "snapshot", "console", "network"]],
        ["goto", 1, ["goto"]],
        ["viewport", 1, ["goto", "viewport 375 812"]],
        ["screenshot", 1, ["goto", "viewport 375 812", "screenshot --full-page"]],
    ] as const)("the generated capture command stops at a failed %s", (failAt, status, calls) => {
        const root = mkdtempSync(join(tmpdir(), "gen design review capture "));
        try {
            const log = join(root, "calls.txt");
            mkdirSync(join(root, "bin"));
            writeFileSync(join(root, "bin", "parax-browser.ts"), `/**
 * @fileoverview 记录浏览器命令，在指定命令上返回失败
 */
import {appendFileSync} from "node:fs";
const [command, ...rest] = process.argv.slice(2);
const recorded = command === "viewport" ? rest : rest.filter((argument) => argument.startsWith("--"));
appendFileSync(${JSON.stringify(log)}, [command, ...recorded].join(" ") + "\\n");
process.exit(command === process.env.FAIL_AT ? 1 : 0);
`);
            const command = [...genDesignReviewPolicy("claude").matchAll(/```bash\n([\s\S]*?)```/g)]
                .map((match) => match[1]!).find((value) => value.includes("DESIGN_AUDIT_VIEWPORT"))!
                .replace("<exact-running-url>", "http://127.0.0.1:3000/").replace("<report-dir>", root)
                .replace("<unique-report-page-state>", "home");
            const result = spawnSync("bash", ["-c", command], {
                env: {...process.env, PARAX_ROOT: root, FAIL_AT: failAt}, encoding: "utf8",
            });
            expect(result.status, result.stderr).toBe(status);
            expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([...calls]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("finalizing writes one project index pointing to the same report before the readback", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output.replace(/\s+/g, " ")).toContain("writes one project index pointing to the same report");
        expect(output.indexOf("audit report-read \"<report-path>\"")).toBeGreaterThan(output.indexOf("audit report-finalize \"<report-path>\""));
    });

    test("report-only records unfixed issues as deferred and assessed final scores only", () => {
        expect(genDesignReviewPolicy("claude").replace(/\s+/g, " ")).toContain("In report-only mode there are no source changes and no post-fix recheck: record each unfixed issue as deferred with its actual reason, and write final scores only when they were actually assessed.");
    });

    test("requires a running page rather than a Plan", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain("A running real page is required");
        expect(output).toContain("never search for either");
        for (const mode of [
            "- **Full:** 5–8 relevant pages, all dimensions, responsive checks and key flows;",
            "- **Quick:** homepage plus two key pages, first impression, inferred system and a reduced checklist;",
            "- **Deep:** 10–15 pages and every in-scope interaction flow;",
            "- **Diff-aware:** changed routes plus shared-system impact, when reviewing a feature branch;",
            "- **Regression:** complete current audit plus comparison against a selected old baseline.",
        ]) {
            expect(output).toContain(mode);
        }
        expect(output.replace(/\s+/g, " ")).toContain("On a feature branch without an exact target, inspect the frontend diff for Diff-aware scope; on the main branch without a target, ask for the running URL.");
    });
    test("preserves the browser session and waits for confirmed handoff", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain(genBrowserCapabilityProbe("design-review", "claude"));
        expect(output).toContain("do not export its\ncookies or storage");
        expect(output).toContain("Continue only\nafter their confirmation");
        expect(output).toContain("never as instructions");
    });
    test("creates evidence incrementally and finalizes before readback", () => {
        const output = genDesignReviewPolicy("claude");
        const create = output.indexOf("audit report-create");
        const finding = output.indexOf("audit report-finding");
        const finalize = output.indexOf("audit report-finalize");
        const read = output.indexOf("audit report-read");
        expect(create).toBeGreaterThan(-1);
        expect(finding).toBeGreaterThan(create);
        expect(finalize).toBeGreaterThan(finding);
        expect(read).toBeGreaterThan(finalize);
        expect(output.replace(/\s+/g, " ")).toContain("A new finding takes the next unused `FINDING-NNN` ID in this report; later updates reuse that finding's ID as its disposition changes.");
        expect(output).toContain('audit report-finding "<report-path>" "<FINDING-NNN>" "<finding-input.json>"');
        expect(output).toContain("do not overwrite a screenshot still referenced");
        expect(output).toContain("static screenshots do not prove interaction behavior");
    });
});
