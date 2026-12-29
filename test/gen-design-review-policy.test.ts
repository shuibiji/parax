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
        const beforeVerify = output.slice(0, output.indexOf('verify --mockup')).replace(/\s+/g, " ");
        expect(beforeVerify).toContain("existing PNG designated for that fix");
        expect(output).toContain('parax-design.ts" verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"');
        const comparison = output.slice(output.indexOf('verify --mockup'), output.indexOf("In report-only mode")).replace(/\s+/g, " ");
        expect(comparison).toMatch(/(?:at least 70|70 or higher)\b[^.]*\b(?:and|with)\b[^.]*no high[- ]severity difference/i);
        expect(output).toContain("`pass:false` means a mismatch");
        expect(output).toContain("invalid response means unverified");
        expect(output).toMatch(/original finding's\s+Fix Result/i);
        expect(output).toContain("No target means no mandatory comparison");
    });


    test("reads the regression baseline after this round's grades and before saving this round's baseline", () => {
        const output = genDesignReviewPolicy("claude");

        const commands = [
            'audit report-scores "<report-path>" baseline "<scores-input.json>"',
            'audit baseline-read "<selected-baseline-path>"',
            'audit report-section "<report-path>" Regression "<comparison-input.json>"',
            'audit baseline-write "<report-path>"',
            'verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"',
            'audit report-scores "<report-path>" final "<final-scores-input.json>"',
            'audit report-finalize "<report-path>"',
        ];
        const positions = commands.map((command) => output.indexOf(command));
        expect(positions.every((position) => position >= 0)).toBe(true);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        const fixes = output.slice(output.indexOf('audit baseline-write "<report-path>"'), output.indexOf("verify --mockup"));
        expect(fixes).toMatch(/authorized fix/i);
        expect(fixes.replace(/\s+/g, " ")).toMatch(/confirm[^.]*browser evidence[^.]*before edit|before edit[^.]*confirm[^.]*browser evidence/i);
        const beforeRead = output.slice(positions[0], positions[1]).replace(/\s+/g, " ");
        expect(beforeRead).toMatch(/no earlier baseline for the same URL[^.]*skip the read and comparison/i);
        expect(beforeRead).toMatch(/reuse\b[^.]*matching complete baseline[^.]*already returned by `?baseline-read`?[^.]*for that URL/i);
        expect(beforeRead).toMatch(/read the selected record in full[^.]*if it has not been read yet/i);
        expect(output.replace(/\s+/g, " ")).toContain("a baseline for another URL is not comparable");
        expect(output.replace(/\s+/g, " ")).toContain("Compare category grade changes, new findings, and resolved findings");
        expect(output.replace(/\s+/g, " ")).toContain("the writer preserves the Phase 6 columns");
        expect(output).toContain("`previous`, `current`, `change`");
        expect(output).toContain("newFindings");
        expect(output).toContain("resolvedFindings");
        const regression = output.replace(/\s+/g, " ");
        expect(regression).toContain("`id`, `title`, `impact`, and `category`");
        expect(regression).toMatch(/(?:by|using) (?:their )?`?title`? and `?category`?/i);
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
        expect(references).toMatch(/pixels of any selected image[^.]*conflict with .*approved constraints.*leave that visual comparison unfinished.*keep the Plan/i);
        expect(output).toContain("Source fixes require a clean worktree and separate authorization");
        expect(references).toMatch(/report-only skips source, test, CI and documentation writes/i);
        expect(output).toContain("never create it just for this Review");
        expect(output.replace(/\s+/g, " ")).toMatch(/reference (?:read )?fails.*continue the independent page audit/i);
    });
    test("shows each captured screenshot to the user, including partial responsive results", () => {
        const text = genDesignReviewPolicy("claude").replace(/\s+/g, " ");
        expect(text).toMatch(/show .*to the user inline/i);
        expect(text).toMatch(/all three responsive .*if .*capture fails, show/i);
    });

    // 截图路径要包含页面标识和实际尺寸
    const captures = ["375x812", "768x1024", "1280x720"].flatMap((size) => [
        `viewport ${size.replace("x", " ")}`, `screenshot --full-page <report-dir>/screenshots/home-${size}.png`,
    ]);
    test.each([
        ["captures all sizes and restores the original viewport", "", [0, 0, 0], ["viewport", ...captures, "viewport 390 844"]],
        ["stops on a viewport change failure", "viewport", [1, 0, 0], ["viewport", "viewport 375 812"]],
        ["restores the viewport after a screenshot failure", "screenshot", [1, 0, 0], ["viewport", ...captures.slice(0, 2), "viewport 390 844"]],
        ["keeps screenshots after a console failure", "console", [0, 1, 0], ["viewport", ...captures, "viewport 390 844"]],
        ["reports an unreadable original viewport", "read-viewport", [0, 0, 0], ["viewport", ...captures]],
        ["skips restoration when the final size matches the original", "default-size", [0, 0, 0], ["viewport", ...captures]],
    ] as const)("%s", (_, failAt, statuses, calls) => {
        const root = mkdtempSync(join(tmpdir(), "gen design review capture "));
        try {
            const log = join(root, "calls.txt");
            mkdirSync(join(root, "bin"));
            writeFileSync(join(root, "bin", "parax-browser.ts"), `/**
 * @fileoverview 记录浏览器命令，在指定命令上返回失败
 */
import {appendFileSync} from "node:fs";
const [command, ...rest] = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, [command, ...rest].join(" ") + "\\n");
if (command === "viewport" && rest.length === 0) {
    if (process.env.FAIL_AT === "read-viewport") {
        console.error("Viewport unavailable");
        process.exit(1);
    }
    console.log(JSON.stringify({ok: true, command, result: {viewport: process.env.FAIL_AT === "default-size" ? {width: 1280, height: 720} : {width: 390, height: 844}}}));
} else if (command === process.env.FAIL_AT) {
    process.exit(1);
}
`);
            const commands = [
                blockWith("screenshot --full-page").replace("<report-dir>", root).replace("<unique-report-page-state>", "home"),
                blockWith('parax-browser.ts" console'), blockWith('parax-browser.ts" network'),
            ];
            const results = commands.map((command) => spawnSync("bash", ["-c", command], {
                env: {...process.env, PARAX_ROOT: root, FAIL_AT: failAt}, encoding: "utf8",
            }));
            expect(results.map((r) => r.status), results.map((r) => r.stderr).join("\n")).toEqual([...statuses]);
            expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([...calls.map((call) => call.replace("<report-dir>", root)), "console", "network"]);
            if (failAt === "read-viewport") {
                expect(results[0]!.stderr).toContain("Viewport unavailable");
            }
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
        expect(policy.indexOf(blockWith("screenshot --full-page"))).toBeGreaterThan(policy.indexOf(resume));
    });

    test("publishes once and hands the verified report and index to the existing TODO step", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output.match(/audit report-finalize/g)).toHaveLength(1);
        const start = output.indexOf('audit report-finalize "<report-path>"');
        expect(start).toBeGreaterThanOrEqual(0);
        const publication = output.slice(start);
        const [success, uncertain] = publication.split(/if publication is uncertain/i);
        expect(success).toContain("`indexPath`");
        expect(success).toContain("`content`");
        expect(success).not.toContain("audit report-read");
        expect(uncertain).toContain('audit report-read "<report-path>"');
        expect(publication).toMatch(/after confirmed publication, handle an existing root TODOS\.md/i);
    });

    test("distinguishes an optional comparison failure from incomplete Regression publication", () => {
        const text = genDesignReviewPolicy("claude").replace(/\s+/g, " ");
        const baseline = text.slice(text.indexOf('audit report-section "<report-path>" Regression'), text.indexOf('audit baseline-write "<report-path>"'));
        expect(baseline).toMatch(/old baseline read fails[^.]*Regression section fails to save[^.]*report the error/i);
        expect(baseline).toMatch(/same record[^.]*leave it untouched[^.]*read and compared[^.]*Regression section has been saved/i);
        expect(baseline).toMatch(/different records.*skip only (?:that|the) comparison/i);
        expect(baseline).toMatch(/(?:without|no)\b[^.]*\b(?:comparison|baseline)\b[^.]*Regression[^.]*unpublished[^.]*\b(?:retain|keep)\b[^.]*audit/i);
        expect(baseline).toMatch(/current baseline write fails.*retain the audit.*defer .*fixes, final grades, and publication/i);
        expect(text).toContain("`fixStatus` and `fixResult`");
        expect(text).toContain("nonempty arrays of absolute PNG paths");
    });

    test("report-only records unfixed issues as deferred and assessed final scores only", () => {
        const text = genDesignReviewPolicy("claude").split(/in report-only mode/i)[1]!.replace(/\s+/g, " ");
        expect(text).toMatch(/no source changes.*no post-fix recheck/i);
        expect(text).toMatch(/deferred.*reason/i);
        expect(text).toMatch(/final scores only when .*assessed/i);
    });

    test("requires a running page rather than a Plan", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain("A running real page is required");
        expect(output).toContain("never search for either");
        const text = output.replace(/\s+/g, " ");
        expect(text).toMatch(/default to Full/i);
        expect(text).toMatch(/narrower .*scope/i);
        for (const [mode, scope] of [
            ["Full", /5–8.*key flows/i], ["Quick", /homepage.*two key pages.*reduced checklist/i],
            ["Deep", /10–15.*every in-scope interaction/i], ["Diff-aware", /changed routes.*shared-system impact/i],
            ["Regression", /current audit.*old baseline/i],
        ] as const) {
            expect(text.split(`**${mode}:**`)[1]?.split("- **")[0]).toMatch(scope);
        }
        expect(text).toMatch(/feature branch without .*target.*frontend diff.*Diff-aware/i);
        expect(text.slice(text.indexOf("On a feature branch"), text.indexOf("On the main branch"))).toContain("If you cannot find it there, ask only for the running URL.");
        expect(text).toMatch(/main .*without a target.*ask for the running URL/i);
    });
    test("preserves the browser session and waits for confirmed handoff", () => {
        const output = genDesignReviewPolicy("claude");
        expect(output).toContain(genBrowserCapabilityProbe("design-review", "claude"));
        expect(output).toMatch(/do not export its\s+cookies or storage/i);
        expect(output).toMatch(/continue only\s+after their confirmation/i);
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
        const findingPolicy = output.slice(create, finding).replace(/\s+/g, " ");
        expect(findingPolicy).toContain("next unused `FINDING-NNN`");
        expect(findingPolicy).toContain("reuse that finding's ID");
        expect(output).toContain('audit report-finding "<report-path>" "<FINDING-NNN>" "<finding-input.json>"');
        expect(findingPolicy).toMatch(/`high`[^.]*`medium`[^.]*`polish`[^.]*`impact`/);
        expect(findingPolicy).toMatch(/`categoryGrades`[^.]*`category`/);
        expect(output.replace(/\s+/g, " ")).toMatch(/`commitSha` only for an actual commit.*`filesChanged` as a nonempty list of nonblank paths/);
        const fixes = output.slice(output.indexOf('audit baseline-write "<report-path>"'), output.indexOf("verify --mockup"));
        expect(fixes).toMatch(/if .*committed.*commit ID|commit only (?:if|when)/is);
        expect(output).toContain("do not overwrite a screenshot still referenced");
        expect(output).toContain("static screenshots do not prove interaction behavior");
    });
});
