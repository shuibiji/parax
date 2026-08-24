/**
 * @fileoverview 读取并改写同一份计划产物里的生成段落。
 */

export const REVIEW_REPORT_HEADING = "## PARAX REVIEW REPORT";
export const CASE_REPORT_HEADING = "## PARAX CASE REPORT";
export const APPROVED_MOCKUPS_HEADING = "## Approved Mockups";
export const PROPOSED_DESIGN_HEADING = "## Proposed DESIGN.md";
export const APPROVED_DESIGN_DIRECTION_HEADING = "## Approved Design Direction";
export const DESIGN_REVIEW_RUN_MARKER = "parax-design-review-run";

export interface ApprovedMockup {
    screen: string;
    path: string;
    runId: string;
    direction: string;
    notes: string;
}

export interface DesignEvidence {
    designReviewRunId: string | null;
    approvedMockups: ApprovedMockup[];
}

interface MarkdownSection {
    heading: string;
    start: number;
    bodyStart: number;
    end: number;
}

/** 忽略 Markdown 围栏中的示例，只返回实际的二级标题。 */
function secondLevelSections(text: string): MarkdownSection[] {
    const found: Array<Omit<MarkdownSection, "end">> = [];
    let fence: {char: string; len: number} | null = null;
    let start = 0;
    while (start <= text.length) {
        const newline = text.indexOf("\n", start);
        const lineEnd = newline < 0 ? text.length : newline;
        const raw = text.slice(start, lineEnd);
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker !== null) {
            const char = marker[1]![0]!;
            const len = marker[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && marker[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}##(?:[ \t]|$)/.test(line) &&
            !/^ {0,3}###(?:[ \t]|$)/.test(line)) {
            found.push({
                heading: line.trim(),
                start,
                bodyStart: newline < 0 ? text.length : newline + 1,
            });
        }
        if (newline < 0) { break; }
        start = newline + 1;
    }
    return found.map((section, index) => ({
        ...section,
        end: found[index + 1]?.start ?? text.length,
    }));
}

function namedSections(text: string, heading: string): MarkdownSection[] {
    return secondLevelSections(text).filter((section) => section.heading === heading);
}

function onlySection(text: string, heading: string): MarkdownSection | null {
    const sections = namedSections(text, heading);
    if (sections.length > 1) {
        throw new Error(`${heading.slice(3)} appears ${sections.length} times`);
    }
    return sections[0] ?? null;
}

function sectionBody(text: string, heading: string): string | null {
    const section = onlySection(text, heading);
    if (section === null) { return null; }
    const body = text.slice(section.bodyStart, section.end).trim();
    return body === "" ? "" : `${body}\n`;
}

function removeSections(text: string, headings: ReadonlySet<string>): string {
    const ranges = secondLevelSections(text)
        .filter((section) => headings.has(section.heading))
        .sort((left, right) => right.start - left.start);
    let result = text;
    for (const range of ranges) {
        result = `${result.slice(0, range.start).trimEnd()}\n${result.slice(range.end).trimStart()}`;
    }
    return result.trimEnd();
}

function appendSection(text: string, heading: string, body: string): string {
    const content = body.trim();
    return `${text.trimEnd()}\n\n${heading}${content === "" ? "" : `\n\n${content}`}\n`;
}

function insertSectionBefore(text: string, heading: string, body: string, anchors: readonly string[]): string {
    const sections = secondLevelSections(text);
    const anchor = anchors
        .map((candidate) => sections.find((section) => section.heading === candidate))
        .find((section) => section !== undefined);
    if (anchor === undefined) {return appendSection(text, heading, body);}
    const before = text.slice(0, anchor.start).trimEnd();
    const after = text.slice(anchor.start).trimStart();
    const content = body.trim();
    return `${before}\n\n${heading}${content === "" ? "" : `\n\n${content}`}\n\n${after.trimEnd()}\n`;
}

function insertBlockBefore(text: string, block: string, anchors: readonly string[]): string {
    const sections = secondLevelSections(text);
    const anchor = anchors
        .map((candidate) => sections.find((section) => section.heading === candidate))
        .find((section) => section !== undefined);
    if (anchor === undefined) {return `${text.trimEnd()}\n\n${block.trim()}\n`;}
    return `${text.slice(0, anchor.start).trimEnd()}\n\n${block.trim()}\n\n${text.slice(anchor.start).trimStart().trimEnd()}\n`;
}

export function extractProposedDesign(text: string): string | null {
    const body = sectionBody(text, PROPOSED_DESIGN_HEADING);
    if (body === null) {return null;}
    const matched = /^(~{4,}|`{4,})markdown\s*\n([\s\S]*?)\n\1\s*$/.exec(body.trim());
    return matched ? `${matched[2]!.trimEnd()}\n` : body;
}

export function replaceProposedDesign(text: string, body: string): string {
    const content = body.trim();
    if (!/^# Design System — .+/m.test(content)) {
        throw new Error("Proposed DESIGN.md must contain a Design System title");
    }
    const without = removeSections(text, new Set([PROPOSED_DESIGN_HEADING]));
    const fenced = `~~~~markdown\n${content}\n~~~~`;
    return insertSectionBefore(without, PROPOSED_DESIGN_HEADING, fenced, [
        APPROVED_DESIGN_DIRECTION_HEADING,
        "## Implementation Tasks",
        "## Decision Audit Trail",
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
}

export function extractApprovedDesignDirection(text: string): string | null {
    return sectionBody(text, APPROVED_DESIGN_DIRECTION_HEADING);
}

export function replaceApprovedDesignDirection(text: string, body: string): string {
    const content = body.trim();
    if (!content) {throw new Error("Approved Design Direction cannot be empty");}
    const without = removeSections(text, new Set([APPROVED_DESIGN_DIRECTION_HEADING]));
    return insertSectionBefore(without, APPROVED_DESIGN_DIRECTION_HEADING, content, [
        "## Implementation Tasks",
        "## Decision Audit Trail",
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
}

interface DesignRunMarker {
    id: string;
    start: number;
    end: number;
}

function designRunMarkers(text: string): DesignRunMarker[] {
    const markers: DesignRunMarker[] = [];
    let fence: {char: string; len: number} | null = null;
    let start = 0;
    while (start <= text.length) {
        const newline = text.indexOf("\n", start);
        const lineEnd = newline < 0 ? text.length : newline;
        const raw = text.slice(start, lineEnd).replace(/\r$/, "");
        const fenceMarker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(raw);
        if (fenceMarker !== null) {
            const char = fenceMarker[1]![0]!;
            const len = fenceMarker[1]!.length;
            if (fence === null) {fence = {char, len};}
            else if (char === fence.char && len >= fence.len && fenceMarker[2]!.trim() === "") {fence = null;}
        } else if (fence === null) {
            const matched = /^<!-- parax-design-review-run: ([A-Za-z0-9][A-Za-z0-9._-]{0,127}) -->$/.exec(raw);
            if (matched !== null) {
                markers.push({id: matched[1]!, start, end: newline < 0 ? text.length : newline + 1});
            }
        }
        if (newline < 0) {break;}
        start = newline + 1;
    }
    return markers;
}

function removeDesignRunMarkers(text: string): string {
    let result = text;
    for (const marker of designRunMarkers(text).sort((left, right) => right.start - left.start)) {
        result = `${result.slice(0, marker.start)}${result.slice(marker.end)}`;
    }
    return result.trimEnd();
}

function parseApprovedMockups(body: string): ApprovedMockup[] {
    const lines = body.split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith(`<!-- ${DESIGN_REVIEW_RUN_MARKER}:`));
    if (lines.length === 0) {return [];}
    if (lines.length < 2 || lines[0] !== "| Screen/Section | Mockup Path | Run ID | Direction | Notes |" ||
        !/^\|(?:\s*:?-+:?\s*\|){5}$/.test(lines[1]!)) {
        throw new Error("Approved Mockups must start with the five-column mockup table");
    }
    const rows = lines.slice(2).map((line, index) => {
        if (!line.startsWith("|") || !line.endsWith("|")) {
            throw new Error(`Approved Mockups row ${index + 1} is not a Markdown table row`);
        }
        const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
        if (cells.length !== 5 || cells.some((cell) => cell === "")) {
            throw new Error(`Approved Mockups row ${index + 1} must contain five non-empty columns`);
        }
        return {
            screen: cells[0]!,
            path: cells[1]!,
            runId: cells[2]!,
            direction: cells[3]!,
            notes: cells[4]!,
        };
    });
    const screens = new Set<string>();
    for (const row of rows) {
        const key = row.screen.toLowerCase();
        if (screens.has(key)) {throw new Error(`Approved Mockups contains duplicate screen: ${row.screen}`);}
        screens.add(key);
    }
    return rows;
}

/** Return the design run and approved mockup rows currently bound to the plan. */
export function extractDesignEvidence(text: string): DesignEvidence {
    const section = onlySection(text, APPROVED_MOCKUPS_HEADING);
    const markers = designRunMarkers(text);
    if (section === null) {
        if (markers.length > 1) {throw new Error(`design review run marker appears ${markers.length} times`);}
        return {designReviewRunId: markers[0]?.id ?? null, approvedMockups: []};
    }
    if (markers.length !== 1) {
        throw new Error(`design review run marker appears ${markers.length} times`);
    }
    const body = text.slice(section.bodyStart, section.end).trim();
    return {designReviewRunId: markers[0]!.id, approvedMockups: parseApprovedMockups(body)};
}

/** Replace the design-owned plan section while preserving review and CASE tail sections. */
export function replaceApprovedMockups(text: string, body: string, designRunId: string): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(designRunId)) {
        throw new Error(`invalid design review run ID: ${designRunId}`);
    }
    const existing = onlySection(text, APPROVED_MOCKUPS_HEADING);
    const markers = designRunMarkers(text);
    if (markers.length > 1 || (existing !== null && markers.length !== 1)) {
        throw new Error(`design review run marker appears ${markers.length} times`);
    }
    const rows = parseApprovedMockups(body);
    const withoutSection = removeSections(text, new Set([APPROVED_MOCKUPS_HEADING]));
    const without = removeDesignRunMarkers(withoutSection);
    const marker = `<!-- ${DESIGN_REVIEW_RUN_MARKER}: ${designRunId} -->`;
    const anchors = [
        "## Implementation Tasks",
        "## Decision Audit Trail",
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ];
    if (rows.length === 0) {return insertBlockBefore(without, marker, anchors);}
    const sectionBody = `${marker}\n\n${approvedMockupTable(rows)}`;
    return insertSectionBefore(without, APPROVED_MOCKUPS_HEADING, sectionBody, anchors);
}

function approvedMockupTable(rows: readonly ApprovedMockup[]): string {
    if (rows.length === 0) {return "";}
    return [
        "| Screen/Section | Mockup Path | Run ID | Direction | Notes |",
        "|----------------|-------------|--------|-----------|-------|",
        ...rows.map((row) =>
            `| ${row.screen} | ${row.path} | ${row.runId} | ${row.direction} | ${row.notes} |`
        ),
    ].join("\n");
}

/** Upsert approved rows by screen while advancing the plan's design review run. */
export function upsertApprovedMockups(text: string, body: string, designRunId: string): string {
    const current = extractDesignEvidence(text);
    const incoming = parseApprovedMockups(body);
    const byScreen = new Map(current.approvedMockups.map((row) => [row.screen.toLowerCase(), row]));
    for (const row of incoming) {byScreen.set(row.screen.toLowerCase(), row);}
    return replaceApprovedMockups(text, approvedMockupTable([...byScreen.values()]), designRunId);
}

/** 返回当前 CASE 正文，不含计划级标题。 */
export function extractCaseReport(text: string): string | null {
    return sectionBody(text, CASE_REPORT_HEADING);
}

/** 返回当前评审报告正文，不含计划级标题。 */
export function extractReviewReport(text: string): string | null {
    return sectionBody(text, REVIEW_REPORT_HEADING);
}

/** 替换唯一的当前 CASE，并把已有评审报告保留在它前面。 */
export function replaceCaseReport(text: string, body: string): string {
    onlySection(text, CASE_REPORT_HEADING);
    const review = sectionBody(text, REVIEW_REPORT_HEADING);
    let result = removeSections(
        text,
        new Set([CASE_REPORT_HEADING, ...(review === null ? [] : [REVIEW_REPORT_HEADING])]),
    );
    if (review !== null) {
        result = appendSection(result, REVIEW_REPORT_HEADING, review);
    }
    return appendSection(result, CASE_REPORT_HEADING, body);
}

/** 替换评审报告，并把可选的终末 CASE 保留在它后面。 */
export function replaceReviewReport(text: string, body: string): string {
    onlySection(text, REVIEW_REPORT_HEADING);
    const caseBody = sectionBody(text, CASE_REPORT_HEADING);
    let result = removeSections(
        text,
        new Set([REVIEW_REPORT_HEADING, ...(caseBody === null ? [] : [CASE_REPORT_HEADING])]),
    );
    result = appendSection(result, REVIEW_REPORT_HEADING, body);
    if (caseBody !== null) {
        result = appendSection(result, CASE_REPORT_HEADING, caseBody);
    }
    return result;
}

/** 返回计划产物中生成段落的排序与重复错误。 */
export function checkPlanArtifactShape(text: string): string[] {
    if (!text.trim()) {return ["Plan artifact cannot be empty"];}
    const problems: string[] = [];
    const sections = secondLevelSections(text);
    const mockups = sections.filter((section) => section.heading === APPROVED_MOCKUPS_HEADING);
    const proposedDesigns = sections.filter((section) => section.heading === PROPOSED_DESIGN_HEADING);
    const approvedDirections = sections.filter((section) => section.heading === APPROVED_DESIGN_DIRECTION_HEADING);
    const reviews = sections.filter((section) => section.heading === REVIEW_REPORT_HEADING);
    const cases = sections.filter((section) => section.heading === CASE_REPORT_HEADING);
    const markers = designRunMarkers(text);
    if (proposedDesigns.length > 1) {
        problems.push(`Proposed DESIGN.md appears ${proposedDesigns.length} times`);
    }
    if (approvedDirections.length > 1) {
        problems.push(`Approved Design Direction appears ${approvedDirections.length} times`);
    }
    const tasks = sections.find((section) => section.heading === "## Implementation Tasks");
    if (proposedDesigns.length === 1) {
        if (tasks && proposedDesigns[0]!.start > tasks.start) {
            problems.push("Proposed DESIGN.md must precede Implementation Tasks");
        }
        const proposal = extractProposedDesign(text);
        if (!proposal?.trim().startsWith("# Design System — ")) {
            problems.push("Proposed DESIGN.md must contain a Design System title");
        }
    }
    if (approvedDirections.length === 1) {
        if (tasks && approvedDirections[0]!.start > tasks.start) {
            problems.push("Approved Design Direction must precede Implementation Tasks");
        }
        if (!extractApprovedDesignDirection(text)?.trim()) {
            problems.push("Approved Design Direction cannot be empty");
        }
        if (proposedDesigns.length === 1 && approvedDirections[0]!.start < proposedDesigns[0]!.start) {
            problems.push("Approved Design Direction must follow Proposed DESIGN.md");
        }
    }
    if (mockups.length > 1) {
        problems.push(`Approved Mockups appears ${mockups.length} times`);
    }
    if (markers.length > 1 || (mockups.length === 1 && markers.length !== 1)) {
        problems.push(`design review run marker appears ${markers.length} times`);
    }
    if (markers.length === 1) {
        const tasks = sections.find((section) => section.heading === "## Implementation Tasks");
        if (tasks !== undefined && markers[0]!.start > tasks.start) {
            problems.push("design review run marker must precede Implementation Tasks");
        }
    }
    if (mockups.length === 1) {
        const tasks = sections.find((section) => section.heading === "## Implementation Tasks");
        if (tasks !== undefined && mockups[0]!.start > tasks.start) {
            problems.push("Approved Mockups must precede Implementation Tasks");
        }
        try {
            extractDesignEvidence(text);
        } catch (error) {
            problems.push((error as Error).message);
        }
    }
    if (reviews.length > 1) {
        problems.push(`PARAX REVIEW REPORT appears ${reviews.length} times`);
    } else if (reviews.length === 1 && sectionBody(text, REVIEW_REPORT_HEADING)?.trim() === "") {
        problems.push("PARAX REVIEW REPORT cannot be empty");
    }
    if (cases.length > 1) {
        problems.push(`PARAX CASE REPORT appears ${cases.length} times`);
    }
    if (cases.length === 1 && sections.at(-1) !== cases[0]) {
        problems.push("PARAX CASE REPORT must be the final second-level section");
    }
    if (reviews.length === 1) {
        const expected = cases.length === 1 ? sections.at(-2) : sections.at(-1);
        if (expected !== reviews[0]) {
            problems.push(cases.length === 1
                ? "PARAX REVIEW REPORT must immediately precede PARAX CASE REPORT"
                : "PARAX REVIEW REPORT must be the final second-level section when CASE is absent");
        }
    }
    return problems;
}
