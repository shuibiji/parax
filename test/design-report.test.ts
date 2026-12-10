/**
 * @fileoverview 验证设计报告的准确节点更新、结构边界和基线消费
 */
import {afterEach, describe, expect, setSystemTime, test} from "bun:test";
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {
    createDesignReport, finalizeDesignReport, readDesignBaseline, readDesignReport,
    writeDesignBaseline, writeDesignReportFinding, writeDesignReportScores, writeDesignReportSection,
} from "../lib/design-audit.ts";

const roots: string[] = [];
// 合成 PNG 只用于验证图片字段，不代表浏览器观察
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==", "base64");
const GRADES = {designScore: "B", aiSlopScore: "C", categoryGrades: {
    hierarchy: "B", typography: "B", spacing: "B", color: "B", interaction: "B",
    responsive: "B", content: "B", aiSlop: "C", motion: "B", performance: "B",
}, rationale: "Synthetic grades for structural verification"};

/**
 * 通过生产入口建立报告和明确标注的合成输入
 */
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "parax-design-report-"));
    roots.push(root);
    const scope = {url: "https://example.invalid/queue", mode: "Full", pages: ["https://example.invalid/queue"],
        references: [], limitations: "Synthetic input; no browser audit is claimed"};
    const report = createDesignReport(root, "fixture", scope);
    const image = join(dirname(report.reportPath), "screenshots", "synthetic.png");
    writeFileSync(image, PNG);
    const finding = {title: "Small queue action", impact: "medium", category: "interaction", page: scope.url,
        evidence: [image], observation: "Synthetic touch-target observation", recommendation: "Use a 44px target"};
    return {root, scope, reportPath: report.reportPath, image, finding};
}

/**
 * 写入收尾测试所需的合成阶段输入和正式基线
 * @param fx 报告夹具
 * @param mode 本次审查范围
 */
function completeBaseline(fx: ReturnType<typeof fixture>, mode = "Full") {
    writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, mode});
    const sections = ["First Impression", "Inferred Design System", "Quick Wins"];
    if (mode !== "Quick") {
        sections.push("Interaction Flows", "Cross-Page Consistency");
    }
    for (const section of sections) {
        writeDesignReportSection(fx.reportPath, section, {body: `Synthetic ${section} input; no browser audit is claimed`});
    }
    if (mode === "Regression") {
        writeDesignReportSection(fx.reportPath, "Regression", {
            categories: Object.fromEntries(Object.entries(GRADES.categoryGrades).map(([key, grade]) =>
                [key, {previous: grade, current: grade, change: "Synthetic unchanged category"}])),
            newFindings: "No synthetic additions", resolvedFindings: "No synthetic resolutions",
        });
    }
    writeDesignReportScores(fx.reportPath, "baseline", GRADES);
    return writeDesignBaseline(fx.reportPath);
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Design report structural contract", () => {
    test("uses local dates for the report, baseline and index", () => {
        const previous = process.env.TZ;
        process.env.TZ = "America/Los_Angeles";
        setSystemTime(new Date("2026-01-01T03:04:05Z"));
        try {
            const fx = fixture();
            expect(fx.reportPath).toContain("/design-audit-20251231/");
            expect(completeBaseline(fx, "Quick").baseline.date).toBe("2025-12-31");
            expect(finalizeDesignReport(fx.reportPath, "tester", "main").indexPath)
                .toEndWith("/tester-main-design-audit-20251231-190405.md");
        } finally {
            setSystemTime();
            if (previous === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = previous;
            }
        }
    });

    test("rejects report-only as an audit mode without replacing the report", () => {
        const fx = fixture();
        const before = readFileSync(fx.reportPath);
        expect(() => createDesignReport(fx.root, "fixture", {...fx.scope, mode: "report-only"})).toThrow("mode");
        expect(readFileSync(fx.reportPath)).toEqual(before);
    });
    test("preserves page descriptions and URLs through creation, updates, and strict readback", () => {
        const fx = fixture();
        const pages = [
            "Checkout recovery page at /; inspect the initial rendered state at 768x900 and record only the most direct selected-reference-versus-page discrepancy.",
            "http://127.0.0.1:44357/ — checkout page, initial rendered state at 768x900, matching the selected PNG",
            "https://EXAMPLE.invalid:443/queue",
            "https://example.invalid/queue?view=active#details",
        ];
        const created = createDesignReport(fx.root, "fixture", {...fx.scope, pages});
        for (const page of pages) {
            expect(created.sections.Scope).toContain(page.replaceAll("#", "\\#"));
        }
        expect(readDesignReport(fx.reportPath)).toEqual(created);
        const updated = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, pages: pages.slice(0, 1)});
        expect(updated.sections.Scope).toContain(pages[0]!);
        expect(updated.sections.Scope).not.toContain(pages[1]!);
        expect(readDesignReport(fx.reportPath)).toEqual(updated);
    });

    test("redacts landing URLs in page descriptions on creation and scope updates", () => {
        const fx = fixture();
        const pages = ["Lookup at http://127.0.0.1/lookup?view=grid&token=sample-query#code=sample-fragment — after returning"];
        for (const report of [createDesignReport(fx.root, "fixture", {...fx.scope, pages}),
            writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, pages})]) {
            expect(report.sections.Scope).not.toMatch(/sample-query|sample-fragment/);
            expect(report.sections.Scope).toContain("Lookup at http://127.0.0.1/lookup?view=grid");
            expect(report.sections.Scope).toContain(" — after returning");
            expect(readDesignReport(fx.reportPath)).toEqual(report);
        }
    });

    test("preserves surrounding punctuation and hash routes when redacting page URLs", () => {
        const fx = fixture();
        const pages = ["Lookup (http://127.0.0.1/lookup?token=sample), then retry.",
            "http://127.0.0.1/#/lookup?view=grid&token=sample"];
        const report = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, pages});
        expect(report.sections.Scope).toContain("Lookup (http://127.0.0.1/lookup?token=%5BREDACTED%5D), then retry.");
        expect(report.sections.Scope).toContain("http://127.0.0.1/\\#/lookup?view=grid&amp;token=%5BREDACTED%5D");
        expect(readDesignReport(fx.reportPath)).toEqual(report);
    });

    test("renders screenshot links and reads their exact paths without changing the file list", () => {
        const fx = fixture();
        const image = join(dirname(fx.image), "Lookup (after) #1.png");
        writeFileSync(image, PNG);
        const report = writeDesignReportFinding(fx.reportPath, "FINDING-001", {...fx.finding,
            evidence: [image], before: [fx.image], after: [image], filesChanged: ["src/lookup.ts"]});
        for (const [field, path] of [["Evidence", image], ["Before", fx.image], ["After", image]] as const) {
            expect(report.sections.Findings).toContain(`- ${field}:\n  - [Screenshot](<${Bun.pathToFileURL(path).href}>)`);
        }
        expect(report.sections.Findings).toContain("- Files Changed:\n  - src/lookup.ts");
        expect(readDesignReport(fx.reportPath).findings[0]).toMatchObject({evidence: [image], before: [fx.image], after: [image]});
    });

    test("keeps external references but rejects findings with screenshots outside the report", () => {
        const fx = fixture();
        const outside = join(fx.root, "reference.png");
        writeFileSync(outside, PNG);
        const scope = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, references: [outside]});
        expect(scope.sections.Scope).toContain(outside);
        for (const field of ["evidence", "before", "after"]) {
            expect(() => writeDesignReportFinding(fx.reportPath, "FINDING-001", {...fx.finding, [field]: [outside]}))
                .toThrow("screenshots");
        }
        const valid = writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        writeFileSync(fx.reportPath, valid.content.replace(Bun.pathToFileURL(fx.image).href, Bun.pathToFileURL(outside).href));
        expect(() => readDesignReport(fx.reportPath)).toThrow("screenshots");
    });

    test("preserves limitation text and lists through creation, updates, and strict readback", () => {
        const fx = fixture();
        const limitations = ["Report-only; no source changes", "Keyboard behavior and basket persistence were not exercised"];
        const created = createDesignReport(fx.root, "fixture", {...fx.scope, limitations});
        expect(created.sections.Scope).toEndWith(`- Limitations:\n  - ${limitations.join("\n  - ")}`);
        expect(readDesignReport(fx.reportPath)).toEqual(created);
        const finding = writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        const text = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, limitations: "Only the initial page state was inspected"});
        expect(text.sections.Scope).toEndWith("- Limitations: Only the initial page state was inspected");
        expect(text.sections.Findings).toBe(finding.sections.Findings);
        expect(readDesignReport(fx.reportPath)).toEqual(text);
        const updated = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope,
            limitations: ["Literal heading: ## Summary\n- Mode: Regression", "No payment was submitted"]});
        expect(updated.sections.Scope).toEndWith("- Limitations:\n  - Literal heading: \\#\\# Summary&\\#10;- Mode: Regression\n  - No payment was submitted");
        expect(updated.sections.Scope).not.toContain(limitations[0]!);
        expect(updated.sections.Findings).toBe(finding.sections.Findings);
        expect(updated.sections).not.toHaveProperty("Summary");
        expect(readDesignReport(fx.reportPath)).toEqual(updated);
    });

    test("rejects non-text limitation entries without changing the report", () => {
        const fx = fixture();
        const bytes = readFileSync(fx.reportPath);
        for (const limitations of [42, {text: "Not a text value"}, ["Valid text", 42], [""], ["NUL\0text"]]) {
            const input = {...fx.scope, limitations};
            expect(() => createDesignReport(fx.root, "fixture", input)).toThrow();
            expect(readFileSync(fx.reportPath)).toEqual(bytes);
            expect(() => writeDesignReportSection(fx.reportPath, "Scope", input)).toThrow();
            expect(readFileSync(fx.reportPath)).toEqual(bytes);
        }
    });

    test("preserves exact reference paths and rejects appended descriptions without changing the report", () => {
        const fx = fixture();
        const plan = join(fx.root, "selected_plan [A] & draft.md");
        writeFileSync(plan, "# Synthetic reference\n");
        const references = [plan, fx.image];
        const created = createDesignReport(fx.root, "fixture", {...fx.scope, references});
        const referenceRows = created.sections.Scope!.match(/^- References:\n((?:  - .*(?:\n|$))*)/m)?.[1] ?? "";
        const readback = [...referenceRows.matchAll(/^  - (.*)$/gm)].map((match) =>
            match[1]!.replace(/\\([\\`*_\[\]#|])/g, "$1").replaceAll("&#10;", "\n")
                .replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&amp;", "&"));
        expect(readback).toEqual(references);
        expect(readDesignReport(fx.reportPath)).toEqual(created);
        const bytes = readFileSync(fx.reportPath);
        for (const index of [0, 1]) {
            const annotated = references.map((path, i) => i === index ? `${path} — selected reference` : path);
            const input = {...fx.scope, references: annotated};
            expect(() => createDesignReport(fx.root, "fixture", input)).toThrow();
            expect(readFileSync(fx.reportPath)).toEqual(bytes);
            expect(() => writeDesignReportSection(fx.reportPath, "Scope", input)).toThrow();
            expect(readFileSync(fx.reportPath)).toEqual(bytes);
            expect(readDesignReport(fx.reportPath)).toEqual(created);
        }
    });

    test("updates one section without interpreting quoted or fenced headings as nodes", () => {
        const fx = fixture();
        const body = "Observed the queue.\n\n```md\n## Scores\n### FINDING-999\n```\n\n> ## Findings\n\n## Summary";
        const first = writeDesignReportSection(fx.reportPath, "First Impression", {body});
        writeDesignReportSection(fx.reportPath, "Inferred Design System", {body: "Known spacing tokens"});
        const changed = writeDesignReportSection(fx.reportPath, "Inferred Design System", {body: "Updated spacing tokens"});
        expect(changed.sections["First Impression"]).toBe(first.sections["First Impression"]);
        expect(changed.sections.Scope).toBe(first.sections.Scope);
        expect(changed.sections["Inferred Design System"]).toBe("Updated spacing tokens");
        expect(changed.sections).not.toHaveProperty("Summary");
        expect(changed.scores).toBeNull();
        expect(readDesignReport(fx.reportPath)).toEqual(changed);
    });

    test("preserves headings below each report node and escapes headings at its boundary", () => {
        const fx = fixture();
        const section = writeDesignReportSection(fx.reportPath, "First Impression", {body: "## Scope\n### Details"});
        expect(section.sections["First Impression"]).toBe("\\## Scope\n### Details");
        const finding = writeDesignReportFinding(fx.reportPath, "FINDING-001", {...fx.finding,
            observation: "#### Fix Result\n##### Details"});
        expect(finding.findings[0]?.observation).toBe("\\#### Fix Result\n##### Details");
        const regression = writeDesignReportSection(fx.reportPath, "Regression", {
            categories: Object.fromEntries(Object.entries(GRADES.categoryGrades).map(([key, grade]) =>
                [key, {previous: grade, current: grade, change: "Unchanged"}])),
            newFindings: "### Resolved Findings\n#### Details", resolvedFindings: "No resolutions",
        });
        expect(regression.sections.Regression).toContain("\\### Resolved Findings\n#### Details");
    });

    test("patches one finding while preserving another and all omitted fields", () => {
        const fx = fixture();
        const first = writeDesignReportFinding(fx.reportPath, "FINDING-001", {...fx.finding,
            title: "Queue | [action] & <state>", observation: "Literal heading follows\n\n#### Fix Result\nNot a result"});
        const second = writeDesignReportFinding(fx.reportPath, "FINDING-002", {...fx.finding, title: "Unrelated spacing"});
        const updated = writeDesignReportFinding(fx.reportPath, "FINDING-001", {fixStatus: "deferred", fixResult: "User requested a report"});
        expect(updated.findings[0]).toEqual({...first.findings[0]!, fixStatus: "deferred", fixResult: "User requested a report"});
        expect(updated.findings[1]).toEqual(second.findings[1]);
        expect(updated.sections.Scope).toBe(first.sections.Scope);
        expect(readDesignReport(fx.reportPath)).toEqual(updated);
    });

    test("keeps baseline columns and baseline JSON unchanged when final grades change", () => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        const initial = writeDesignReportScores(fx.reportPath, "baseline", GRADES);
        const baseline = writeDesignBaseline(fx.reportPath);
        const bytes = readFileSync(baseline.path);
        const changed = writeDesignReportScores(fx.reportPath, "final", {...GRADES, designScore: "A", rationale: "Synthetic final assessment"});
        expect(changed.scores?.baseline).toEqual(initial.scores?.baseline);
        expect(changed.scores?.final?.designScore).toBe("A");
        expect(readFileSync(baseline.path)).toEqual(bytes);
        expect(readDesignBaseline(baseline.path)).toEqual(baseline.baseline);
        expect(() => writeDesignBaseline(fx.reportPath)).toThrow("before final scores");
        expect(readFileSync(baseline.path)).toEqual(bytes);
    });

    test("replaces only the final rationale on retries and locks baseline scores", () => {
        const fx = fixture();
        const baseline = "Baseline layout\n\nBaseline contrast";
        const first = "Final layout\n\nFinal contrast";
        const revised = "Revised finding\n\nUpdated grade";
        writeDesignReportScores(fx.reportPath, "baseline", {...GRADES, rationale: baseline});
        const final = writeDesignReportScores(fx.reportPath, "final", {...GRADES, rationale: first});
        expect(final.scores?.rationale).toBe(`${baseline}\n\n${first}`);
        const input = {...GRADES, designScore: "A", rationale: revised};
        const updated = writeDesignReportScores(fx.reportPath, "final", input);
        expect(updated.scores?.rationale).toBe(`${baseline}\n\n${revised}`);
        expect(updated.content).toContain(`${baseline}\n\n${revised}`);
        expect(writeDesignReportScores(fx.reportPath, "final", input).content).toBe(updated.content);
        expect(() => writeDesignReportScores(fx.reportPath, "baseline", GRADES)).toThrow("before final scores");
        expect(readDesignReport(fx.reportPath)).toEqual(updated);
    });

    test("keeps an unmarked final report intact when its rationale boundary is ambiguous", () => {
        const fx = fixture();
        writeDesignReportScores(fx.reportPath, "baseline", {...GRADES, rationale: "Layout\n\nContrast"});
        const final = writeDesignReportScores(fx.reportPath, "final", {...GRADES, rationale: "Updated spacing"});
        const unmarked = final.content.replace(/^<!-- baseline-length: \d+ -->\n/m, "");
        writeFileSync(fx.reportPath, unmarked);
        expect(() => writeDesignReportScores(fx.reportPath, "final", GRADES)).toThrow("baseline rationale boundary");
        expect(readFileSync(fx.reportPath, "utf8")).toBe(unmarked);
    });

    test("reads an old same-path baseline before replacing it with the current report", () => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        writeDesignReportScores(fx.reportPath, "baseline", GRADES);
        const previous = writeDesignBaseline(fx.reportPath);
        const consumed = readDesignBaseline(previous.path);
        createDesignReport(fx.root, "fixture", fx.scope);
        writeDesignReportScores(fx.reportPath, "baseline", {...GRADES, designScore: "A"});
        const comparison = writeDesignReportSection(fx.reportPath, "Regression", {
            categories: Object.fromEntries(Object.entries(consumed.categoryGrades).map(([key, grade]) =>
                [key, {previous: grade, current: grade, change: "Unchanged"}])),
            newFindings: "No new fixture findings", resolvedFindings: "Not checked on a running page",
        });
        expect(comparison.sections.Regression).toContain("Not checked on a running page");
        const current = writeDesignBaseline(fx.reportPath);
        expect(current.path).toBe(previous.path);
        expect(consumed).toMatchObject({designScore: "B", findings: [{id: "FINDING-001"}]});
        expect(current.baseline).toMatchObject({designScore: "A", findings: []});
        expect(readDesignBaseline(current.path)).toEqual(current.baseline);
    });

    test("rejects malformed nodes without writing a patch or an index", () => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        const original = readFileSync(fx.reportPath, "utf8");
        const invalid = [original + "\n## Scope\n\nDuplicate\n",
            original.replace("### FINDING-001", "### FINDING-001\n\n### FINDING-001"),
            original.replace("- Impact: medium", "- Impact: invalid"),
            original.replace("- Title: Small queue action\n", ""),
            original + "\n## First Impression\n\nOut of order\n"];
        for (const content of invalid) {
            expect(content).not.toBe(original);
            writeFileSync(fx.reportPath, content);
            expect(() => readDesignReport(fx.reportPath)).toThrow();
            expect(() => writeDesignReportFinding(fx.reportPath, "FINDING-001", {title: "Changed"})).toThrow();
            expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow();
            expect(readFileSync(fx.reportPath, "utf8")).toBe(content);
            expect(readdirSync(join(fx.root, "projects", "fixture"))).toEqual(["designs"]);
        }
    });

    test("rejects malformed patches and unavailable screenshots without changing the report", () => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        const bytes = readFileSync(fx.reportPath);
        for (const patch of [{category: "constructor"}, {impact: "urgent"}, {fixStatus: "done"},
            {title: ""}, {unexpected: true}, {evidence: [join(dirname(fx.image), "missing.png")]}]) {
            expect(() => writeDesignReportFinding(fx.reportPath, "FINDING-001", patch)).toThrow();
            expect(readFileSync(fx.reportPath)).toEqual(bytes);
        }
        expect(() => writeDesignReportSection(fx.reportPath, "Findings", {body: "Wrong operation"})).toThrow();
        expect(() => writeDesignReportScores(fx.reportPath, "final", GRADES)).toThrow();
        expect(readFileSync(fx.reportPath)).toEqual(bytes);
    });

    test("keeps an incremental Scope readable but refuses to publish it", () => {
        const fx = fixture();
        const bytes = readFileSync(fx.reportPath);
        expect(Object.keys(readDesignReport(fx.reportPath).sections)).toEqual(["Scope"]);
        expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow();
        expect(readFileSync(fx.reportPath)).toEqual(bytes);
        expect(readdirSync(join(fx.root, "projects", "fixture"))).toEqual(["designs"]);
    });

    test.each(["Full", "Quick", "Deep", "Diff-aware", "Regression"])("requires completed baseline nodes for %s", (mode) => {
        const fx = fixture();
        completeBaseline(fx, mode);
        const original = readFileSync(fx.reportPath, "utf8");
        const sections = ["First Impression", "Inferred Design System", "Scores", "Quick Wins"];
        if (mode !== "Quick") {
            sections.push("Interaction Flows", "Cross-Page Consistency");
        }
        if (mode === "Regression") {
            sections.push("Regression");
        }
        for (const section of sections) {
            const incomplete = original.replace(new RegExp(`^## ${section}\\n[\\s\\S]*?(?=^## |$(?![\\s\\S]))`, "m"), "");
            expect(incomplete).not.toBe(original);
            writeFileSync(fx.reportPath, incomplete);
            expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow(section);
            expect(readFileSync(fx.reportPath, "utf8")).toBe(incomplete);
            expect(readdirSync(join(fx.root, "projects", "fixture"))).toEqual(["designs"]);
        }
    });

    test("requires the persisted Phase 6 baseline before writing an index", () => {
        const fx = fixture();
        const baseline = completeBaseline(fx);
        rmSync(baseline.path);
        const bytes = readFileSync(fx.reportPath);
        expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow();
        expect(readFileSync(fx.reportPath)).toEqual(bytes);
        expect(readdirSync(join(fx.root, "projects", "fixture"))).toEqual(["designs"]);
    });

    test("rejects a persisted baseline that disagrees with the report", () => {
        const fx = fixture();
        const baseline = completeBaseline(fx);
        const bytes = readFileSync(fx.reportPath);
        for (const patch of [{url: "https://other.invalid/"}, {designScore: "A"},
            {categoryGrades: {...GRADES.categoryGrades, interaction: "A"}}]) {
            writeFileSync(baseline.path, JSON.stringify({...baseline.baseline, ...patch}));
            expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow("baseline");
            expect(readFileSync(fx.reportPath)).toEqual(bytes);
            expect(readdirSync(join(fx.root, "projects", "fixture"))).toEqual(["designs"]);
        }
    });

    test("publishes a Quick report without inventing full-scope nodes or final grades", () => {
        const fx = fixture();
        completeBaseline(fx, "Quick");
        writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, mode: "Quick",
            limitations: ["Synthetic quick audit", "No final browser assessment is claimed"]});
        const baseline = writeDesignBaseline(fx.reportPath);
        const bytes = readFileSync(baseline.path);
        const finalized = finalizeDesignReport(fx.reportPath, "tester", "main");
        expect(finalized.sections).not.toHaveProperty("Interaction Flows");
        expect(finalized.sections).not.toHaveProperty("Cross-Page Consistency");
        expect(finalized.sections).not.toHaveProperty("Regression");
        expect(finalized.scores?.final).toBeNull();
        expect(readFileSync(baseline.path)).toEqual(bytes);
        expect(readFileSync(finalized.indexPath, "utf8")).toContain(`Report: ${fx.reportPath}`);
    });

    test("derives report-only counts and writes an index only after real dispositions", () => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        completeBaseline(fx);
        expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow("actual disposition");
        writeDesignReportFinding(fx.reportPath, "FINDING-001", {fixStatus: "deferred", fixResult: "Report only"});
        const finalized = finalizeDesignReport(fx.reportPath, "tester", "main");
        expect(readDesignReport(fx.reportPath)).toEqual({reportPath: finalized.reportPath, content: finalized.content,
            sections: finalized.sections, findings: finalized.findings, scores: finalized.scores});
        expect(finalized.sections.Summary).toContain("Deferred findings: 1");
        expect(finalized.sections.Summary).toContain("B → not assessed");
        expect(finalized.scores?.final).toBeNull();
        expect(readFileSync(finalized.indexPath, "utf8")).toContain(finalized.sections["PR Summary"]!);
        expect(readFileSync(finalized.indexPath, "utf8")).toContain(`Report: ${fx.reportPath}`);
    });
});
