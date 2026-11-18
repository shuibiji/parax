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

/**
 * 取出包含指定命令的生成代码块
 * @param marker 命令的特征文字
 */
function blockWith(marker: string): string {
    const blocks = [...genDesignReviewPolicy("claude").matchAll(/```bash\n([\s\S]*?)```/g)];
    const block = blocks.find((match) => match[1]!.includes(marker));
    expect(block, marker).toBeDefined();
    return block![1]!;
}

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

        const commands = [
            'audit report-scores "<report-path>" baseline "<scores-input.json>"',
            'audit baseline-read "<selected-old-baseline.json>"',
            'audit report-section "<report-path>" Regression "<comparison-input.json>"',
            'audit baseline-write "<report-path>"',
            "For authorized fixes, confirm an issue from browser evidence before editing.",
            'verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"',
            'audit report-scores "<report-path>" final "<final-scores-input.json>"',
            'audit report-finalize "<report-path>"',
        ];
        const positions = commands.map((command) => output.indexOf(command));
        expect(positions.every((position) => position >= 0)).toBe(true);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        expect(output.replace(/\s+/g, " ")).toContain("For Regression, and in any other mode when this project already has an earlier baseline for the same URL, once this round's audit and baseline grades are complete");
        expect(output.replace(/\s+/g, " ")).toContain("a baseline for another URL is not comparable");
        expect(output.replace(/\s+/g, " ")).toContain("Compare category grade changes, new findings, and resolved findings");
        expect(output.replace(/\s+/g, " ")).toContain("the writer preserves the Phase 6 columns");
        expect(output).toContain("`previous`, `current`, `change`");
        expect(output).toContain("newFindings");
        expect(output).toContain("resolvedFindings");
        const regression = output.replace(/\s+/g, " ");
        expect(regression).toContain("`id`, `title`, `impact`, and `category`");
        expect(regression).toMatch(/resolvedFindings` only when .*corresponding page and state/);
        expect(regression).toContain("record the coverage limit");
    });
    test("keeps selected references and source authorization distinct", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain("Read only references the user actually selects");
        expect(output).toContain("not an approved image or a substitute for the running page");
        expect(output).toContain('parax-design.ts" finalized read "<exact-design-dir>"');
        const references = output.replace(/\s+/g, " ");
        expect(references).toContain("complete `metadata` and `content` from the same read");
        expect(references).toMatch(/compare .*selected .*actual screenshots of the corresponding page and state/i);
        expect(references).toContain("Record the specific observations");
        expect(references).toMatch(/already-read .*point to different images for the same comparison, report the difference and its effect even if the comparison stays unfinished/i);
        expect(references).toMatch(/pixels conflict with .*approved constraints.*leave that visual comparison unfinished.*keep the Plan/i);
        expect(output).toContain("Source fixes require a clean worktree and separate authorization");
        expect(output).toContain("report-only\nskips source, test, CI and documentation writes");
        expect(output).toContain("never create it just for this Review");
        expect(output.replace(/\s+/g, " ")).toMatch(/reference (?:read )?fails.*continue the independent page audit/i);
    });
    test("captures each page at the three contract viewports", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain("for DESIGN_AUDIT_VIEWPORT in 375x812 768x1024 1280x720");
        expect(output).toContain("\"<report-dir>/screenshots/<unique-report-page-state>-${DESIGN_AUDIT_WIDTH}x${DESIGN_AUDIT_HEIGHT}.png\"");
    });

    // 三个视口都成功时的截图命令
    const captures = ["viewport 375 812", "screenshot --full-page", "viewport 768 1024", "screenshot --full-page", "viewport 1280 720", "screenshot --full-page"];
    test.each([
        ["", [0, 0, 0], captures],
        ["viewport", [1, 0, 0], ["viewport 375 812"]],
        ["screenshot", [1, 0, 0], ["viewport 375 812", "screenshot --full-page"]],
        ["console", [0, 1, 0], captures],
    ] as const)("capture and diagnostics keep independent results when %s fails", (failAt, statuses, calls) => {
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
            const commands = [
                blockWith("DESIGN_AUDIT_VIEWPORT").replace("<report-dir>", root).replace("<unique-report-page-state>", "home"),
                blockWith('parax-browser.ts" console'), blockWith('parax-browser.ts" network'),
            ];
            const results = commands.map((command) => spawnSync("bash", ["-c", command], {
                env: {...process.env, PARAX_ROOT: root, FAIL_AT: failAt}, encoding: "utf8",
            }));
            expect(results.map((r) => r.status), results.map((r) => r.stderr).join("\n")).toEqual([...statuses]);
            expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([...calls, "console", "network"]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("only a confirmed target is captured and resume runs in its own block", () => {
        const policy = genDesignReviewPolicy("claude");
        const navigate = blockWith('goto "<exact-running-url>"');
        expect(navigate).toContain("snapshot");
        expect(navigate).not.toContain("screenshot");
        expect(navigate).toContain('goto "<exact-running-url>" || exit $?');
        const handoff = blockWith("Complete the blocked browser step");
        expect(handoff).not.toMatch(/parax-browser\.ts" (state|resume)/);
        const resume = blockWith('parax-browser.ts" resume');
        expect(resume).not.toContain("screenshot");
        expect(policy.indexOf(resume)).toBeGreaterThan(policy.indexOf(handoff));
        expect(policy.indexOf(blockWith("DESIGN_AUDIT_VIEWPORT"))).toBeGreaterThan(policy.indexOf(resume));
    });

    test("publishes once and hands the verified report and index to the existing TODO step", () => {
        const output = genDesignReviewPolicy("claude");
        const publication = output.slice(output.indexOf('audit report-finalize "<report-path>"'));
        expect(publication).toContain("`indexPath`");
        expect(publication).toContain("`content`");
        expect(publication).toContain("existing root TODOS.md");
        expect(publication).not.toContain('bun "${PARAX_ROOT}/bin/parax-design.ts" audit report-read');
        expect(output).not.toContain("inspect the existing report before replacing it");
        expect(output).not.toContain("A non-zero report command stops the workflow");
    });

    test("distinguishes an optional comparison failure from incomplete Regression publication", () => {
        const text = genDesignReviewPolicy("claude").replace(/\s+/g, " ");
        expect(text).toMatch(/old baseline (read )?fails.*report the error.*other modes/i);
        expect(text).toMatch(/Regression mode.*unpublished.*comparison/i);
        expect(text).toMatch(/current baseline write fails.*retain the audit.*defer .*fixes, final grades, and publication/i);
        expect(text).toContain("`fixStatus` and `fixResult`");
        expect(text).toContain("nonempty arrays of absolute PNG paths");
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
    test("creates evidence incrementally and finalizes after the findings", () => {
        const output = genDesignReviewPolicy("claude");
        const create = output.indexOf("audit report-create");
        const finding = output.indexOf("audit report-finding");
        const finalize = output.indexOf("audit report-finalize");
        expect(create).toBeGreaterThan(-1);
        expect(finding).toBeGreaterThan(create);
        expect(finalize).toBeGreaterThan(finding);
        expect(output.replace(/\s+/g, " ")).toContain("A new finding takes the next unused `FINDING-NNN` ID in this report; later updates reuse that finding's ID as its disposition changes.");
        expect(output).toContain('audit report-finding "<report-path>" "<FINDING-NNN>" "<finding-input.json>"');
        expect(output.replace(/\s+/g, " ")).toContain("Use `high`, `medium`, or `polish` for `impact` and one of the ten `categoryGrades` keys below for `category`.");
        expect(output.replace(/\s+/g, " ")).toMatch(/`commitSha` only for an actual commit.*`filesChanged` as a nonempty list of nonblank paths/);
        expect(output).toContain("do not overwrite a screenshot still referenced");
        expect(output).toContain("static screenshots do not prove interaction behavior");
    });
});
