/**
 * @fileoverview 读取并改写同一份计划产物里的生成段落
 */

// 计划评审报告的固定二级标题
export const REVIEW_REPORT_HEADING = "## PARAX REVIEW REPORT";
// 计划 CASE 报告的固定二级标题
export const CASE_REPORT_HEADING = "## PARAX CASE REPORT";
// 已批准设计稿的固定二级标题
export const APPROVED_MOCKUPS_HEADING = "## Approved Mockups";
// 拟议设计系统的固定二级标题
export const PROPOSED_DESIGN_HEADING = "## Proposed DESIGN.md";
// 已批准设计方向的固定二级标题
export const APPROVED_DESIGN_DIRECTION_HEADING = "## Approved Design Direction";
// 设计评审运行标记的固定名称
export const DESIGN_REVIEW_RUN_MARKER = "parax-design-review-run";

// 计划中记录的一行已批准设计稿
export interface ApprovedMockup {
    screen: string;
    path: string;
    runId: string;
    direction: string;
    notes: string;
}

// 计划当前绑定的设计评审证据
export interface DesignEvidence {
    designReviewRunId: string | null;
    approvedMockups: ApprovedMockup[];
}

// Markdown 二级标题在原文中的位置范围
interface MarkdownSection {
    heading: string;
    start: number;
    bodyStart: number;
    end: number;
}

/**
 * 忽略 Markdown 围栏中的示例并定位实际二级标题
 *
 * @param text 完整的计划 Markdown
 * @returns 按原文顺序排列的二级标题范围
 */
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
            const markerCharacter = marker[1]![0]!;
            const markerLength = marker[1]!.length;
            if (fence === null) {
                fence = {char: markerCharacter, len: markerLength};
            } else if (
                markerCharacter === fence.char
                && markerLength >= fence.len
                && marker[2]!.trim() === ""
            ) {
                fence = null;
            }
        } else if (
            fence === null
            && /^ {0,3}##(?:[ \t]|$)/.test(line)
            && !/^ {0,3}###(?:[ \t]|$)/.test(line)
        ) {
            found.push({
                heading: line.trim(),
                start,
                bodyStart: newline < 0 ? text.length : newline + 1,
            });
        }
        if (newline < 0) {
            break;
        }
        start = newline + 1;
    }
    return found.map((section, index) => ({
        ...section,
        end: found[index + 1]?.start ?? text.length,
    }));
}

/**
 * 查找计划中具有指定标题的全部二级段落
 *
 * @param text 完整的计划 Markdown
 * @param heading 要匹配的完整二级标题
 * @returns 所有匹配段落的位置范围
 */
function namedSections(text: string, heading: string): MarkdownSection[] {
    return secondLevelSections(text).filter((section) => section.heading === heading);
}

/**
 * 获取指定标题的唯一段落并拒绝重复项
 *
 * @param text 完整的计划 Markdown
 * @param heading 要匹配的完整二级标题
 * @returns 唯一匹配段落，不存在时返回空值
 */
function onlySection(text: string, heading: string): MarkdownSection | null {
    const sections = namedSections(text, heading);
    if (sections.length > 1) {
        throw new Error(`${heading.slice(3)} appears ${sections.length} times`);
    }
    return sections[0] ?? null;
}

/**
 * 读取指定二级段落的规范化正文
 *
 * @param text 完整的计划 Markdown
 * @param heading 要读取的完整二级标题
 * @returns 保留末尾换行的正文，不存在时返回空值
 */
function sectionBody(text: string, heading: string): string | null {
    const section = onlySection(text, heading);
    if (section === null) {
        return null;
    }
    const body = text.slice(section.bodyStart, section.end).trim();
    return body === "" ? "" : `${body}\n`;
}

/**
 * 从计划中移除指定标题的全部二级段落
 *
 * @param text 完整的计划 Markdown
 * @param headings 要移除的完整二级标题集合
 * @returns 移除目标段落后的计划文本
 */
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

/**
 * 在计划末尾追加一个二级段落
 *
 * @param text 完整的计划 Markdown
 * @param heading 要追加的完整二级标题
 * @param body 段落正文
 * @returns 追加段落后的计划文本
 */
function appendSection(text: string, heading: string, body: string): string {
    const content = body.trim();
    return `${text.trimEnd()}\n\n${heading}${content === "" ? "" : `\n\n${content}`}\n`;
}

/**
 * 在首个可用锚点前插入一个二级段落
 *
 * @param text 完整的计划 Markdown
 * @param heading 要插入的完整二级标题
 * @param body 段落正文
 * @param anchors 按优先级排列的后继标题
 * @returns 插入段落后的计划文本
 */
function insertSectionBefore(
    text: string,
    heading: string,
    body: string,
    anchors: readonly string[],
): string {
    const sections = secondLevelSections(text);
    const anchor = anchors
        .map((candidate) => sections.find((section) => section.heading === candidate))
        .find((section) => section !== undefined);
    if (anchor === undefined) {
        return appendSection(text, heading, body);
    }
    const before = text.slice(0, anchor.start).trimEnd();
    const after = text.slice(anchor.start).trimStart();
    const content = body.trim();
    return `${before}\n\n${heading}${content === "" ? "" : `\n\n${content}`}\n\n${after.trimEnd()}\n`;
}

/**
 * 在首个可用锚点前插入一段完整 Markdown 块
 *
 * @param text 完整的计划 Markdown
 * @param block 要插入的 Markdown 块
 * @param anchors 按优先级排列的后继标题
 * @returns 插入块后的计划文本
 */
function insertBlockBefore(
    text: string,
    block: string,
    anchors: readonly string[],
): string {
    const sections = secondLevelSections(text);
    const anchor = anchors
        .map((candidate) => sections.find((section) => section.heading === candidate))
        .find((section) => section !== undefined);
    if (anchor === undefined) {
        return `${text.trimEnd()}\n\n${block.trim()}\n`;
    }
    return `${text.slice(0, anchor.start).trimEnd()}\n\n${block.trim()}\n\n${text.slice(anchor.start).trimStart().trimEnd()}\n`;
}

/**
 * 读取计划中的拟议 DESIGN.md 正文并解开专用围栏
 *
 * @param text 完整的计划 Markdown
 * @returns 拟议设计正文，不存在时返回空值
 */
export function extractProposedDesign(text: string): string | null {
    const body = sectionBody(text, PROPOSED_DESIGN_HEADING);
    if (body === null) {
        return null;
    }
    const matched = /^(~{4,}|`{4,})markdown\s*\n([\s\S]*?)\n\1\s*$/.exec(body.trim());
    return matched ? `${matched[2]!.trimEnd()}\n` : body;
}

/**
 * 校验并替换计划中的拟议 DESIGN.md 段落
 *
 * @param text 完整的计划 Markdown
 * @param body 新的设计系统正文
 * @returns 写入专用围栏后的计划文本
 */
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

/**
 * 读取计划中的已批准设计方向正文
 *
 * @param text 完整的计划 Markdown
 * @returns 已批准设计方向，不存在时返回空值
 */
export function extractApprovedDesignDirection(text: string): string | null {
    return sectionBody(text, APPROVED_DESIGN_DIRECTION_HEADING);
}

/**
 * 校验并替换计划中的已批准设计方向
 *
 * @param text 完整的计划 Markdown
 * @param body 新的已批准设计方向正文
 * @returns 替换设计方向后的计划文本
 */
export function replaceApprovedDesignDirection(text: string, body: string): string {
    const content = body.trim();
    if (!content) {
        throw new Error("Approved Design Direction cannot be empty");
    }
    const without = removeSections(text, new Set([APPROVED_DESIGN_DIRECTION_HEADING]));
    return insertSectionBefore(without, APPROVED_DESIGN_DIRECTION_HEADING, content, [
        "## Implementation Tasks",
        "## Decision Audit Trail",
        REVIEW_REPORT_HEADING,
        CASE_REPORT_HEADING,
    ]);
}

// 设计评审运行标记在原文中的位置
interface DesignRunMarker {
    id: string;
    start: number;
    end: number;
}

/**
 * 忽略代码围栏并定位计划中的设计评审运行标记
 *
 * @param text 完整的计划 Markdown
 * @returns 按原文顺序排列的设计运行标记
 */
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
            const markerCharacter = fenceMarker[1]![0]!;
            const markerLength = fenceMarker[1]!.length;
            if (fence === null) {
                fence = {char: markerCharacter, len: markerLength};
            } else if (
                markerCharacter === fence.char
                && markerLength >= fence.len
                && fenceMarker[2]!.trim() === ""
            ) {
                fence = null;
            }
        } else if (fence === null) {
            const matched = /^<!-- parax-design-review-run: ([A-Za-z0-9][A-Za-z0-9._-]{0,127}) -->$/
                .exec(raw);
            if (matched !== null) {
                markers.push({
                    id: matched[1]!,
                    start,
                    end: newline < 0 ? text.length : newline + 1,
                });
            }
        }
        if (newline < 0) {
            break;
        }
        start = newline + 1;
    }
    return markers;
}

/**
 * 从计划中移除全部设计评审运行标记
 *
 * @param text 完整的计划 Markdown
 * @returns 移除标记后的计划文本
 */
function removeDesignRunMarkers(text: string): string {
    let result = text;
    for (const marker of designRunMarkers(text).sort((left, right) => right.start - left.start)) {
        result = `${result.slice(0, marker.start)}${result.slice(marker.end)}`;
    }
    return result.trimEnd();
}

/**
 * 解析并校验已批准设计稿的五列表格
 *
 * @param body 已批准设计稿段落正文
 * @returns 表格中的设计稿记录
 */
function parseApprovedMockups(body: string): ApprovedMockup[] {
    const lines = body.split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => (
            line !== ""
            && !line.startsWith(`<!-- ${DESIGN_REVIEW_RUN_MARKER}:`)
        ));
    if (lines.length === 0) {
        return [];
    }
    if (
        lines.length < 2
        || lines[0] !== "| Screen/Section | Mockup Path | Run ID | Direction | Notes |"
        || !/^\|(?:\s*:?-+:?\s*\|){5}$/.test(lines[1]!)
    ) {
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
        if (screens.has(key)) {
            throw new Error(`Approved Mockups contains duplicate screen: ${row.screen}`);
        }
        screens.add(key);
    }
    return rows;
}

/**
 * 读取计划当前绑定的设计运行和已批准设计稿
 *
 * @param text 完整的计划 Markdown
 * @returns 设计评审运行标识与已批准设计稿列表
 */
export function extractDesignEvidence(text: string): DesignEvidence {
    const section = onlySection(text, APPROVED_MOCKUPS_HEADING);
    const markers = designRunMarkers(text);
    if (section === null) {
        if (markers.length > 1) {
            throw new Error(`design review run marker appears ${markers.length} times`);
        }
        return {designReviewRunId: markers[0]?.id ?? null, approvedMockups: []};
    }
    if (markers.length !== 1) {
        throw new Error(`design review run marker appears ${markers.length} times`);
    }
    const body = text.slice(section.bodyStart, section.end).trim();
    return {
        designReviewRunId: markers[0]!.id,
        approvedMockups: parseApprovedMockups(body),
    };
}

/**
 * 替换设计维护的计划段落，并保留评审与 CASE 尾部段落
 *
 * @param text 完整的计划 Markdown
 * @param body 新的已批准设计稿表格正文
 * @param designRunId 新的设计评审运行标识
 * @returns 替换设计证据后的计划文本
 */
export function replaceApprovedMockups(
    text: string,
    body: string,
    designRunId: string,
): string {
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
    if (rows.length === 0) {
        return insertBlockBefore(without, marker, anchors);
    }
    const sectionBody = `${marker}\n\n${approvedMockupTable(rows)}`;
    return insertSectionBefore(without, APPROVED_MOCKUPS_HEADING, sectionBody, anchors);
}

/**
 * 将已批准设计稿记录序列化为固定五列表格
 *
 * @param rows 已批准设计稿记录
 * @returns Markdown 表格，记录为空时返回空字符串
 */
function approvedMockupTable(rows: readonly ApprovedMockup[]): string {
    if (rows.length === 0) {
        return "";
    }
    return [
        "| Screen/Section | Mockup Path | Run ID | Direction | Notes |",
        "|----------------|-------------|--------|-----------|-------|",
        ...rows.map((row) => (
            `| ${row.screen} | ${row.path} | ${row.runId} | ${row.direction} | ${row.notes} |`
        )),
    ].join("\n");
}

/**
 * 按页面名称合并已批准设计稿并推进设计评审运行
 *
 * @param text 完整的计划 Markdown
 * @param body 待合并的已批准设计稿表格正文
 * @param designRunId 新的设计评审运行标识
 * @returns 合并设计稿后的计划文本
 */
export function upsertApprovedMockups(
    text: string,
    body: string,
    designRunId: string,
): string {
    const current = extractDesignEvidence(text);
    const incoming = parseApprovedMockups(body);
    const byScreen = new Map(current.approvedMockups.map((row) => [
        row.screen.toLowerCase(),
        row,
    ]));
    for (const row of incoming) {
        byScreen.set(row.screen.toLowerCase(), row);
    }
    return replaceApprovedMockups(text, approvedMockupTable([...byScreen.values()]), designRunId);
}

/**
 * 读取当前 CASE 正文，不包含计划级标题
 *
 * @param text 完整的计划 Markdown
 * @returns 当前 CASE 正文，不存在时返回空值
 */
export function extractCaseReport(text: string): string | null {
    return sectionBody(text, CASE_REPORT_HEADING);
}

/**
 * 读取当前评审报告正文，不包含计划级标题
 *
 * @param text 完整的计划 Markdown
 * @returns 当前评审报告正文，不存在时返回空值
 */
export function extractReviewReport(text: string): string | null {
    return sectionBody(text, REVIEW_REPORT_HEADING);
}

/**
 * 替换唯一的当前 CASE，并把已有评审报告保留在它前面
 *
 * @param text 完整的计划 Markdown
 * @param body 新的 CASE 正文
 * @returns 替换 CASE 后的计划文本
 */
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

/**
 * 替换评审报告，并把可选的终末 CASE 保留在它后面
 *
 * @param text 完整的计划 Markdown
 * @param body 新的评审报告正文
 * @returns 替换评审报告后的计划文本
 */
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

/**
 * 检查计划生成段落的顺序、唯一性与内容结构
 *
 * @param text 完整的计划 Markdown
 * @returns 发现的结构问题列表
 */
export function checkPlanArtifactShape(text: string): string[] {
    if (!text.trim()) {
        return ["Plan artifact cannot be empty"];
    }
    const problems: string[] = [];
    const sections = secondLevelSections(text);
    const mockups = sections.filter(
        (section) => section.heading === APPROVED_MOCKUPS_HEADING,
    );
    const proposedDesigns = sections.filter(
        (section) => section.heading === PROPOSED_DESIGN_HEADING,
    );
    const approvedDirections = sections.filter(
        (section) => section.heading === APPROVED_DESIGN_DIRECTION_HEADING,
    );
    const reviews = sections.filter(
        (section) => section.heading === REVIEW_REPORT_HEADING,
    );
    const cases = sections.filter(
        (section) => section.heading === CASE_REPORT_HEADING,
    );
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
        if (
            proposedDesigns.length === 1
            && approvedDirections[0]!.start < proposedDesigns[0]!.start
        ) {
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
    } else if (
        reviews.length === 1
        && sectionBody(text, REVIEW_REPORT_HEADING)?.trim() === ""
    ) {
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
            if (cases.length === 1) {
                problems.push(
                    "PARAX REVIEW REPORT must immediately precede PARAX CASE REPORT",
                );
            } else {
                problems.push(
                    "PARAX REVIEW REPORT must be the final second-level section when CASE is absent",
                );
            }
        }
    }
    return problems;
}
