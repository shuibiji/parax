/**
 * @fileoverview 验证设计对比板的自包含页面和反馈载荷校验
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    generateDesignBoardHtml,
    parseDesignFeedback,
} from "../lib/design-board.ts";

const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
const dirs: string[] = [];

/**
 * 创建包含两张图片的设计板夹具
 * @returns 临时目录和图片路径
 */
function fixture(): {dir: string; a: string; b: string} {
    const dir = mkdtempSync(join(tmpdir(), "parax-design-board-"));
    dirs.push(dir);
    const a = join(dir, "variant-A.png");
    const b = join(dir, "variant-B.png");
    writeFileSync(a, TINY_PNG);
    writeFileSync(b, TINY_PNG);
    return {dir, a, b};
}

afterEach(() => {
    for (const directory of dirs.splice(0)) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("design comparison board", () => {
    test("renders a self-contained board with structured submit, regenerate, and remix actions", () => {
        const {a, b} = fixture();
        const html = generateDesignBoardHtml({
            title: "Checkout directions",
            runId: "run-board",
            revision: 3,
            capabilityToken: "board-secret-token",
            variants: [
                {label: "A", imagePath: a, mimeType: "image/png"},
                {label: "B", imagePath: b, mimeType: "image/png"},
            ],
        });

        expect(html).toContain("Checkout directions");
        expect(html).toContain("data:image/png;base64,");
        expect(html).toContain("Option A");
        expect(html).toContain("Option B");
        expect(html).toContain("./api/feedback");
        expect(html).toContain("./api/progress");
        expect(html).toContain("action: 'submit'");
        expect(html).toContain("action: 'regenerate'");
        expect(html).toContain("action: 'remix'");
        expect(html).toContain('const runId = "run-board"');
        expect(html).toContain("let revision = 3");
        expect(html).toContain('"board-secret-token"');
        expect(html).toEndWith("\n");
        expect(html).not.toEndWith("\n\n");
        expect(html).not.toContain("\r");
        expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=|https?:\/\//i);
    });

    test("accepts one bounded structured submit payload", () => {
        const payload = parseDesignFeedback({
            runId: "run-board",
            revision: 3,
            action: "submit",
            preferred: "B",
            ratings: {A: 3, B: 5},
            comments: {A: "Too dense", B: "Clear"},
            overall: "Use B",
        }, {
            runId: "run-board",
            revision: 3,
            labels: ["A", "B"],
        });

        expect(payload).toEqual({
            runId: "run-board",
            revision: 3,
            action: "submit",
            preferred: "B",
            ratings: {A: 3, B: 5},
            comments: {A: "Too dense", B: "Clear"},
            overall: "Use B",
        });
    });

    test("rejects stale, cross-run, malformed, and out-of-range browser input", () => {
        const expected = {runId: "run-board", revision: 3, labels: ["A", "B"]};
        const valid = {
            runId: "run-board",
            revision: 3,
            action: "regenerate",
            preferred: "A",
            ratings: {A: 4},
            comments: {},
            overall: null,
        };

        expect(() => parseDesignFeedback({...valid, revision: 2}, expected)).toThrow(/revision/i);
        expect(() => parseDesignFeedback({...valid, runId: "other"}, expected)).toThrow(/run/i);
        expect(() => parseDesignFeedback({...valid, preferred: "C"}, expected)).toThrow(/variant|preferred/i);
        expect(() => parseDesignFeedback({...valid, ratings: {A: 9}}, expected)).toThrow(/rating/i);
        expect(() => parseDesignFeedback({...valid, action: "execute"}, expected)).toThrow(/action/i);
        expect(() => parseDesignFeedback("not an object", expected)).toThrow(/object/i);
    });

    test("treats comments as inert data and enforces payload text limits", () => {
        const commandLikeText = "$(touch /tmp/never-run) && rm -rf /";
        const parsed = parseDesignFeedback({
            runId: "run-board",
            revision: 1,
            action: "remix",
            preferred: null,
            ratings: {},
            comments: {A: commandLikeText},
            overall: commandLikeText,
            remix: {layout: "A", color: "B"},
        }, {runId: "run-board", revision: 1, labels: ["A", "B"]});
        expect(parsed.comments.A).toBe(commandLikeText);
        expect(parsed.overall).toBe(commandLikeText);

        expect(() => parseDesignFeedback({
            ...parsed,
            overall: "x".repeat(20_001),
        }, {runId: "run-board", revision: 1, labels: ["A", "B"]})).toThrow(/long|limit|size/i);
    });
});
