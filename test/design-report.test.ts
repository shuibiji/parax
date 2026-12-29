/**
 * @fileoverview 验证设计报告的准确节点更新、结构边界和基线消费
 */
import {findProject, withParaxDbReadOnly, withProjectWrite} from "../lib/db";
import {projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, setSystemTime, test} from "bun:test";
import {mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, dirname, join} from "node:path";

import {
    createDesignReport, finalizeDesignReport, readDesignBaseline, readDesignReport,
    writeDesignBaseline, writeDesignReportFinding, writeDesignReportScores, writeDesignReportSection,
} from "../lib/design/design-audit.ts";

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
    const project = join(root, "projects", "fixture");
    const content = (kind = "audit") => projectRows(project, "SELECT content FROM parax_designs WHERE kind = ?", kind)[0]?.content as string;
    const replace = (text: string) => withProjectWrite(root, "fixture", (db, id) => {
        db.run("UPDATE parax_designs SET content = ? WHERE project_id = ? AND kind = 'audit'", [text, id]);
    });
    const baselineJson = () => projectRows(project, `SELECT meta_json FROM parax_designs
        WHERE kind = 'baseline' AND run_key = ?`, basename(dirname(report.reportPath)))[0]!.meta_json;
    return {root, scope, reportPath: report.reportPath, image, finding, project, content, replace, baselineJson};
}

/**
 * 还原报告范围中逐行转义的引用路径
 * @param scope 报告的范围正文
 */
function referencePaths(scope: string): string[] {
    const referenceRows = scope.match(/^- References:\n((?:  - .*(?:\n|$))*)/m)?.[1] ?? "";
    return [...referenceRows.matchAll(/^  - (.*)$/gm)].map((match) =>
        match[1]!.replace(/\\([\\`*_\[\]#|])/g, "$1").replaceAll("&#10;", "\n")
            .replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&amp;", "&"));
}

/**
 * 写入收尾测试所需的合成阶段输入和正式基线
 * @param fx 报告夹具
 * @param mode 本次审查范围
 */
function completeBaseline(fx: ReturnType<typeof fixture>, mode = "Full") {
    const report = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, mode});
    const sections = ["First Impression", "Inferred Design System"];
    if (mode !== "Quick") {
        sections.push("Interaction Flows", "Cross-Page Consistency");
    }
    const stages = sections.map((section) => `## ${section}\n\nSynthetic ${section} input; no browser audit is claimed`);
    fx.replace(["# Design Audit", "## Scope", report.sections.Scope, ...stages,
        ...(report.sections.Findings ? ["## Findings", report.sections.Findings] : []),
        "## Quick Wins", "Synthetic Quick Wins input; no browser audit is claimed\n"].join("\n\n"));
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

/**
 * 准备可发布的报告和审计收尾命令
 */
function finalizeFixture() {
    const fx = fixture();
    completeBaseline(fx, "Quick");
    const git = join(fx.root, process.platform === "win32" ? "git.cmd" : "git");
    const args = [process.execPath, join(import.meta.dir, "../bin/parax-design.ts"), "audit", "report-finalize", fx.reportPath];
    const env = {...process.env, PARAX_STATE_ROOT: fx.root, PARAX_PROJECT_SLUG: "fixture", PATH: `${fx.root}${delimiter}${process.env.PATH}`};
    return {fx, git, args, env};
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
            expect(basename(dirname(fx.reportPath))).toBe("design-audit-20251231");
            expect(completeBaseline(fx, "Quick").baseline.date).toBe("2025-12-31");
            const {indexPath} = finalizeDesignReport(fx.reportPath, "tester", "main");
            expect(indexPath).toBe(join(fx.project, "tester-main-design-audit-20251231-190405.md"));
            expect(projectRows(fx.project, "SELECT run_key FROM parax_designs WHERE kind = 'audit_index'"))
                .toEqual([{run_key: basename(indexPath)}]);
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
        const before = fx.content();
        expect(() => createDesignReport(fx.root, "fixture", {...fx.scope, mode: "report-only"})).toThrow("mode");
        expect(fx.content()).toEqual(before);
    });
    test("links the selected Plan and keeps same-day domains separate", () => {
        const fx = fixture();
        const key = "tester--main-plan-20260822-120000.md";
        const ref = seedPlan(fx.project, key, "# Plan: Queue\n");
        const other = createDesignReport(fx.root, "fixture", {...fx.scope, url: "https://other.invalid/", references: [ref]});
        expect(readDesignReport(other.reportPath)).toEqual(other);
        expect(readDesignReport(fx.reportPath).sections.Scope).toContain("example.invalid");
        expect(projectRows(fx.project, "SELECT d.domain, p.plan_key FROM parax_designs d JOIN parax_plans p ON d.plan_id = p.id"))
            .toEqual([{domain: "other.invalid", plan_key: key}]);
        expect(() => writeDesignReportSection(other.reportPath, "Scope", {...fx.scope, references: [`parax-plan://other/${key}`]})).toThrow("current project");
    });

    test("preserves a moved optional reference on read and unrelated edits but rejects new registration", () => {
        const fx = fixture();
        const input = {...fx.scope, references: [fx.image]};
        const created = createDesignReport(fx.root, "fixture", input);
        rmSync(fx.image);
        expect(readDesignReport(fx.reportPath)).toEqual(created);
        const edited = writeDesignReportSection(fx.reportPath, "First Impression", {body: "Queue layout"});
        expect(edited.sections.Scope).toBe(created.sections.Scope);
        expect(() => writeDesignReportSection(fx.reportPath, "Scope", input)).toThrow("ENOENT");
        expect(() => createDesignReport(fx.root, "fixture", input)).toThrow("ENOENT");
        expect(createDesignReport(fx.root, "fixture", fx.scope).sections.Scope).not.toContain(fx.image);
    });

    test("publishes the audit index under HEAD outside a Git repository", () => {
        const {fx, args, env} = finalizeFixture();
        const result = Bun.spawnSync(args, {cwd: fx.root, env});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(projectRows(fx.project, "SELECT branch FROM parax_designs WHERE kind = 'audit_index'"))
            .toEqual([{branch: "HEAD"}]);
    });

    test("rejects a rev-parse error without publishing the audit index", () => {
        const {fx, git, args, env} = finalizeFixture();
        writeFileSync(git, process.platform === "win32"
            ? '@echo off\r\nif "%1"=="rev-parse" (echo permission denied 1>&2 & exit /b 128)\r\n'
            : '#!/bin/sh\nif [ "$1" = rev-parse ]; then echo "permission denied" >&2; exit 128; fi\n', {mode: 0o755});
        const failed = Bun.spawnSync(args, {cwd: fx.root, env});
        expect(failed.exitCode).toBe(1);
        expect(failed.stderr.toString()).toContain("permission denied");
        expect(fx.content("audit_index")).toBeUndefined();
    });

    test("rejects a branch lookup error and publishes under HEAD for a detached checkout", () => {
        const {fx, git, args, env} = finalizeFixture();
        writeFileSync(git, process.platform === "win32"
            ? '@echo off\r\nif "%1"=="rev-parse" (cd & exit /b 0)\r\necho branch lookup failed 1>&2\r\nexit /b 1\r\n'
            : '#!/bin/sh\nif [ "$1" = rev-parse ]; then pwd; else echo "branch lookup failed" >&2; exit 1; fi\n', {mode: 0o755});
        const failed = Bun.spawnSync(args, {cwd: fx.root, env});
        expect(failed.exitCode).toBe(1);
        expect(failed.stderr.toString()).toContain("branch lookup failed");
        expect(fx.content("audit_index")).toBeUndefined();
        writeFileSync(git, process.platform === "win32"
            ? '@echo off\r\nif "%1"=="rev-parse" cd\r\nexit /b 0\r\n'
            : '#!/bin/sh\nif [ "$1" = rev-parse ]; then pwd; fi\n');
        const detached = Bun.spawnSync(args, {cwd: fx.root, env});
        expect(detached.exitCode, detached.stderr.toString()).toBe(0);
        expect(projectRows(fx.project, "SELECT branch FROM parax_designs WHERE kind = 'audit_index'"))
            .toEqual([{branch: "HEAD"}]);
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

    test.each(["create", "update"])("redacts landing URLs in page descriptions on scope %s", (action) => {
        const fx = fixture();
        const pages = ["Lookup at http://127.0.0.1/lookup?view=grid&token=sample-query#code=sample-fragment — after returning"];
        const report = action === "create" ? createDesignReport(fx.root, "fixture", {...fx.scope, pages})
            : writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, pages});
        expect(report.sections.Scope).not.toMatch(/sample-query|sample-fragment/);
        expect(report.sections.Scope).toContain("Lookup at http://127.0.0.1/lookup?view=grid");
        expect(report.sections.Scope).toContain(" — after returning");
        expect(readDesignReport(fx.reportPath)).toEqual(report);
    });

    test.each(["https://example.invalid", "example.invalid"])("redacts entire quoted report parameters for %s", (host) => {
        const fx = fixture();
        const url = `${host}/queue?code="first&second#third"&view=grid#/callback?token='a&b#c'&next=end`;
        fx.scope.url = url;
        writeDesignReportFinding(fx.reportPath, "FINDING-001", {...fx.finding, page: url});
        const {path} = completeBaseline(fx, "Quick");
        const expected = "https://example.invalid/queue?code=%5BREDACTED%5D&view=grid#/callback?token=%5BREDACTED%5D&next=end";
        expect(readDesignBaseline(path).url).toBe(expected);
        expect(readDesignReport(fx.reportPath).findings[0]!.page).toBe(expected);
        expect(fx.content()).not.toMatch(/first|second|third/);
    });

    test("keeps a trailing path space before a report query", () => {
        const fx = fixture();
        const report = createDesignReport(fx.root, "fixture", {...fx.scope, url: "https://example.invalid/queue ?view=grid"});
        expect(report.sections.Scope).toContain("https://example.invalid/queue%20?view=grid");
    });

    test("still rejects invalid report URLs with quoted parameters", () => {
        const fx = fixture();
        for (const url of ['file:///queue?code="a&b"', 'https://user@example.invalid/?token="a&b"',
            'https://bad host/?code="a&b"', 'https://example.invalid ?code="a&b"']) {
            expect(() => createDesignReport(fx.root, "fixture", {...fx.scope, url})).toThrow(/URL/);
        }
    });

    test("redacts quoted query and route values in page descriptions without losing surrounding text", () => {
        const fx = fixture();
        const pages = [`visit "https://example.test/?code='demo value'&view=list#/callback?token="one&two#three"&next=end" now`];
        const report = createDesignReport(fx.root, "fixture", {...fx.scope, pages});
        expect(report.sections.Scope).toContain(
            'visit "https://example.test/?code=%5BREDACTED%5D&amp;view=list\\#/callback?token=%5BREDACTED%5D&amp;next=end" now',
        );
        expect(readDesignReport(fx.reportPath)).toEqual(report);
    });

    test("preserves surrounding punctuation and hash routes when redacting page URLs", () => {
        const fx = fixture();
        const pages = ["Lookup (http://127.0.0.1/lookup?token=sample), then retry.",
            "http://127.0.0.1/#/lookup?view=grid&token=sample",
            "https://example.test/books/O'Reilly#/callback?code=demo"];
        const report = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, pages});
        expect(report.sections.Scope).toContain("Lookup (http://127.0.0.1/lookup?token=%5BREDACTED%5D), then retry.");
        expect(report.sections.Scope).toContain("http://127.0.0.1/\\#/lookup?view=grid&amp;token=%5BREDACTED%5D");
        expect(report.sections.Scope).toContain("https://example.test/books/O'Reilly\\#/callback?code=%5BREDACTED%5D");
        expect(readDesignReport(fx.reportPath)).toEqual(report);
    });

    test("accepts physical screenshots under a linked state root and registers their relative paths", () => {
        const fx = fixture();
        const sandbox = mkdtempSync(join(tmpdir(), "parax-design-link-"));
        roots.push(sandbox);
        const linked = join(sandbox, "state");
        symlinkSync(fx.root, linked, "junction");
        const {reportPath} = createDesignReport(linked, "fixture", fx.scope);
        const evidence = [realpathSync(fx.image)];
        writeDesignReportFinding(reportPath, "FINDING-001", {...fx.finding, evidence});
        expect(readDesignReport(reportPath).findings[0]?.evidence).toEqual(evidence);
        expect(projectRows(fx.project, "SELECT rel_path FROM parax_assets"))
            .toEqual([{rel_path: `designs/${basename(dirname(reportPath))}/screenshots/synthetic.png`}]);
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
        expect(projectRows(fx.project, "SELECT rel_path FROM parax_assets ORDER BY rel_path"))
            .toEqual([image, fx.image].map((path) => ({rel_path: path.slice(fx.project.length + 1).replaceAll("\\", "/")})));
        expect(report.sections.Findings).toContain("- Files Changed:\n  - src/lookup.ts");
        expect(readDesignReport(fx.reportPath).findings[0]).toMatchObject({evidence: [image], before: [fx.image], after: [image]});
    });

    test.each(["evidence", "before", "after"])("keeps external references but rejects outside %s screenshots", (field) => {
        const fx = fixture();
        const outside = join(fx.root, "reference.png");
        writeFileSync(outside, PNG);
        const scope = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, references: [outside]});
        expect(referencePaths(scope.sections.Scope!)).toEqual([outside]);
        expect(() => writeDesignReportFinding(fx.reportPath, "FINDING-001", {...fx.finding, [field]: [outside]}))
            .toThrow("screenshots");
        const target = join(dirname(fx.image), `${field}.png`);
        writeFileSync(target, PNG);
        const valid = writeDesignReportFinding(fx.reportPath, "FINDING-001", {...fx.finding, [field]: [target]});
        fx.replace(valid.content.replace(Bun.pathToFileURL(target).href, Bun.pathToFileURL(outside).href));
        expect(() => readDesignReport(fx.reportPath)).toThrow("screenshots");
    });

    test("redacts URLs in both text and list limitations", () => {
        const fx = fixture();
        const text = "Stopped at https://example.invalid/login?token=sample-credit&view=grid";
        const created = createDesignReport(fx.root, "fixture", {...fx.scope, limitations: text});
        const updated = writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, limitations: [text]});
        for (const report of [created, updated]) {
            expect(report.content).toContain("Stopped at https://example.invalid/login?token=%5BREDACTED%5D&amp;view=grid");
            expect(report.content).not.toContain("sample-credit");
        }
        expect(readDesignReport(fx.reportPath)).toEqual(updated);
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

    test.each([42, {text: "Not a text value"}, ["Valid text", 42], [""], ["NUL\0text"]].map((limitations) => ({limitations})))(
        "rejects invalid limitations without changing the report: %j", ({limitations}) => {
            const fx = fixture();
            const bytes = fx.content();
            const input = {...fx.scope, limitations};
            expect(() => createDesignReport(fx.root, "fixture", input)).toThrow("design report text must be non-empty");
            expect(fx.content()).toEqual(bytes);
            expect(() => writeDesignReportSection(fx.reportPath, "Scope", input)).toThrow("design report text must be non-empty");
            expect(fx.content()).toEqual(bytes);
        },
    );

    test.each([0, 1])("preserves exact reference paths and rejects a description on reference %i", (index) => {
        const fx = fixture();
        const plan = join(fx.root, "selected_plan [A] & draft.md");
        writeFileSync(plan, "# Synthetic reference\n");
        const references = [plan, fx.image];
        const created = createDesignReport(fx.root, "fixture", {...fx.scope, references});
        expect(referencePaths(created.sections.Scope!)).toEqual(references);
        expect(readDesignReport(fx.reportPath)).toEqual(created);
        const bytes = fx.content();
        const annotated = references.map((path, i) => i === index ? `${path} — selected reference` : path);
        const input = {...fx.scope, references: annotated};
        expect(() => createDesignReport(fx.root, "fixture", input)).toThrow("ENOENT");
        expect(fx.content()).toEqual(bytes);
        expect(() => writeDesignReportSection(fx.reportPath, "Scope", input)).toThrow("ENOENT");
        expect(fx.content()).toEqual(bytes);
        expect(readDesignReport(fx.reportPath)).toEqual(created);
    });

    test("treats an HTML comment opener inside a fenced example as literal text", () => {
        const fx = fixture();
        const body = "```html\n<!--\n```\n\nObserved state";
        writeDesignReportSection(fx.reportPath, "First Impression", {body});
        expect(readDesignReport(fx.reportPath).sections["First Impression"]).toBe(body);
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

    test("rejects a missing report update without registering a project in an existing database", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-design-report-"));
        roots.push(root);
        const project = join(root, "projects", "fixture");
        const reportPath = join(project, "designs/design-audit-20260822/design-audit-example.invalid.md");
        expect(projectRows(project, "SELECT kind FROM parax_designs")).toEqual([]);
        withProjectWrite(root, "other", () => {});
        expect(() => writeDesignReportSection(reportPath, "First Impression", {body: "Queue layout"}))
            .toThrow(`design report not found: ${reportPath}`);
        expect(withParaxDbReadOnly(root, db => findProject(db, "fixture"))).toBeNull();
    });

    test("rejects an invalid finding ID before looking up the report", () => {
        const fx = fixture();
        const missing = join(dirname(fx.reportPath), "design-audit-missing.invalid.md");
        expect(() => writeDesignReportFinding(missing, "FINDING-1", fx.finding)).toThrow("finding ID");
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
        const bytes = fx.baselineJson();
        const changed = writeDesignReportScores(fx.reportPath, "final", {...GRADES, designScore: "A", rationale: "Synthetic final assessment"});
        expect(changed.scores?.baseline).toEqual(initial.scores?.baseline);
        expect(changed.scores?.final?.designScore).toBe("A");
        expect(fx.baselineJson()).toBe(bytes);
        expect(readDesignBaseline(baseline.path)).toEqual(baseline.baseline);
        expect(() => writeDesignBaseline(fx.reportPath)).toThrow("before final scores");
        expect(fx.baselineJson()).toBe(bytes);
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

    test.each(["Layout", "Layout\n\nContrast"])("keeps an unmarked final report intact for baseline %j", (rationale) => {
        const fx = fixture();
        writeDesignReportScores(fx.reportPath, "baseline", {...GRADES, rationale});
        const final = writeDesignReportScores(fx.reportPath, "final", {...GRADES, rationale: "Updated spacing"});
        const unmarked = final.content.replace(/^<!-- baseline-length: \d+ -->\n/m, "");
        fx.replace(unmarked);
        expect(() => writeDesignReportScores(fx.reportPath, "final", GRADES)).toThrow("baseline rationale boundary");
        expect(fx.content()).toBe(unmarked);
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

    test.each([
        ["duplicate scope", /$/, "\n## Scope\n\nDuplicate\n", "unknown, duplicate, or reordered design report section: Scope"],
        ["duplicate finding", /### FINDING-001[\s\S]+$/, "$&\n$&", "invalid or duplicate design report finding ID"],
        ["invalid finding ID", "### FINDING-001", "### FINDING-1", "invalid design report finding ID"],
        ["invalid impact", "- Impact: medium", "- Impact: invalid", "invalid design report finding impact or category"],
        ["missing title", "- Title: Small queue action\n", "", "design report requires fields: id, title, impact, category, page, evidence, observation, recommendation"],
        ["reordered section", /$/, "\n## First Impression\n\nOut of order\n", "unknown, duplicate, or reordered design report section: First Impression"],
    ] as const)("rejects %s without writing a patch or an index", (_, target, replacement, error) => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        const original = fx.content();
        const content = original.replace(target, replacement);
        expect(content).not.toBe(original);
        fx.replace(content);
        expect(() => readDesignReport(fx.reportPath)).toThrow(error);
        expect(() => writeDesignReportFinding(fx.reportPath, "FINDING-001", {title: "Changed"})).toThrow(error);
        expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow(error);
        expect(fx.content()).toBe(content);
        expect(fx.content("audit_index")).toBeUndefined();
    });

    test.each([
        [{category: "constructor"}, "invalid design report finding impact or category"],
        [{impact: "urgent"}, "invalid design report finding impact or category"],
        [{fixStatus: "done"}, "invalid design report fix status"], [{title: ""}, "design report text must be non-empty"],
        [{unexpected: true}, "design report requires fields: ; optional: title, impact, category, page, evidence, fixStatus, commitSha, filesChanged, before, after, observation, recommendation, fixResult"],
    ] as const)("rejects a malformed finding patch without changing the report: %j", (patch, error) => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        const bytes = fx.content();
        expect(() => writeDesignReportFinding(fx.reportPath, "FINDING-001", patch)).toThrow(error);
        expect(fx.content()).toEqual(bytes);
    });

    test("rejects missing screenshots and invalid report operations without changing the report", () => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        const bytes = fx.content();
        const evidence = [join(dirname(fx.image), "missing.png")];
        expect(() => writeDesignReportFinding(fx.reportPath, "FINDING-001", {evidence})).toThrow("ENOENT");
        expect(fx.content()).toEqual(bytes);
        expect(() => writeDesignReportSection(fx.reportPath, "Findings", {body: "Wrong operation"})).toThrow("use the finding, scores, or finalize operation for this design report section");
        expect(() => writeDesignReportScores(fx.reportPath, "final", GRADES)).toThrow("design report final scores require the actual baseline scores");
        expect(fx.content()).toEqual(bytes);
    });

    test("keeps an incremental Scope readable but refuses to publish it", () => {
        const fx = fixture();
        const bytes = fx.content();
        expect(Object.keys(readDesignReport(fx.reportPath).sections)).toEqual(["Scope"]);
        expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow("design report lacks completed sections: First Impression, Inferred Design System, Scores, Quick Wins, Interaction Flows, Cross-Page Consistency");
        expect(fx.content()).toEqual(bytes);
        expect(fx.content("audit_index")).toBeUndefined();
    });

    test.each(["Full", "Quick", "Deep", "Diff-aware", "Regression"].flatMap((mode) => {
        const sections = ["First Impression", "Inferred Design System", "Scores", "Quick Wins"];
        if (mode !== "Quick") {
            sections.push("Interaction Flows", "Cross-Page Consistency");
        }
        if (mode === "Regression") {
            sections.push("Regression");
        }
        return sections.map((section) => [mode, section] as const);
    }))("requires %s reports to include %s", (mode, section) => {
        const fx = fixture();
        completeBaseline(fx, mode);
        const original = fx.content();
        const incomplete = original.replace(new RegExp(`^## ${section}\\n[\\s\\S]*?(?=^## |$(?![\\s\\S]))`, "m"), "");
        expect(incomplete).not.toBe(original);
        fx.replace(incomplete);
        expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow(section);
        expect(fx.content()).toBe(incomplete);
        expect(fx.content("audit_index")).toBeUndefined();
    });

    test("requires the persisted Phase 6 baseline before writing an index", () => {
        const fx = fixture();
        completeBaseline(fx);
        withProjectWrite(fx.root, "fixture", (db, id) => {
            db.run("DELETE FROM parax_designs WHERE project_id = ? AND kind = 'baseline'", [id]);
        });
        const bytes = fx.content();
        expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow("design report baseline does not match the persisted Phase 6 baseline");
        expect(fx.content()).toEqual(bytes);
        expect(fx.content("audit_index")).toBeUndefined();
    });

    test.each([{url: "https://other.invalid/"}, {designScore: "A"}, {categoryGrades: {...GRADES.categoryGrades, interaction: "A"}}])(
        "rejects a persisted baseline that disagrees with the report: %j", (patch) => {
            const fx = fixture();
            const baseline = completeBaseline(fx);
            const bytes = fx.content();
            withProjectWrite(fx.root, "fixture", (db, id) => {
                db.run("UPDATE parax_designs SET meta_json = ? WHERE project_id = ? AND kind = 'baseline'",
                    [JSON.stringify({...baseline.baseline, ...patch}), id]);
            });
            expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow("baseline");
            expect(fx.content()).toEqual(bytes);
            expect(fx.content("audit_index")).toBeUndefined();
        },
    );

    test("preserves cookie banner display parameters in the design baseline", () => {
        const fx = fixture();
        fx.scope.url = "https://example.invalid/queue?showCookieBanner=1";
        const {path} = completeBaseline(fx, "Quick");
        expect(readDesignBaseline(path).url).toBe("https://example.invalid/queue?showCookieBanner=1");
    });

    test("publishes a Quick report without inventing full-scope nodes or final grades", () => {
        const fx = fixture();
        const baseline = completeBaseline(fx, "Quick");
        writeDesignReportSection(fx.reportPath, "Scope", {...fx.scope, mode: "Quick",
            limitations: ["Synthetic quick audit", "No final browser assessment is claimed"]});
        const bytes = fx.baselineJson();
        const finalized = finalizeDesignReport(fx.reportPath, "tester", "main");
        expect(finalized.sections).not.toHaveProperty("Interaction Flows");
        expect(finalized.sections).not.toHaveProperty("Cross-Page Consistency");
        expect(finalized.sections).not.toHaveProperty("Regression");
        expect(finalized.scores?.final).toBeNull();
        expect(fx.baselineJson()).toBe(bytes);
        expect(readDesignBaseline(baseline.path)).toEqual(baseline.baseline);
        expect(fx.content("audit_index")).toBe(`${finalized.sections["PR Summary"]}\n\nReport: ${fx.reportPath}\n`);
    });

    test("derives report-only counts and writes an index only after real dispositions", () => {
        const fx = fixture();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", fx.finding);
        completeBaseline(fx);
        expect(() => finalizeDesignReport(fx.reportPath, "tester", "main")).toThrow("actual disposition");
        expect(fx.content("audit_index")).toBeUndefined();
        writeDesignReportFinding(fx.reportPath, "FINDING-001", {fixStatus: "deferred", fixResult: "Report only"});
        const finalized = finalizeDesignReport(fx.reportPath, "tester", "main");
        expect(readDesignReport(fx.reportPath)).toEqual(finalized);
        expect(finalized.sections.Summary).toContain("Deferred findings: 1");
        expect(finalized.sections.Summary).toContain("B → not assessed");
        expect(finalized.scores?.final).toBeNull();
        expect(fx.content("audit_index")).toBe(`${finalized.sections["PR Summary"]}\n\nReport: ${fx.reportPath}\n`);
    });
});
