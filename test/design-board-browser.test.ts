/**
 * @fileoverview 验证设计看板从网页操作到反馈入库和重新加载的完整交互
 */
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium, type Browser, type BrowserContext, type Page} from "playwright";

import {resolveBrowserExecutablePath, resolveBrowserLaunchEnv} from "../lib/browser/browser-chromium.ts";
import {clearPendingFeedback, readDesignApproval, readDesignFeedback, writeDesignApproval} from "../lib/design/design-records.ts";
import {generateDesignBoardHtml} from "../lib/design/design-board.ts";
import {createDesignDaemonRuntime} from "../lib/design/design-daemon.ts";
import {PNG_1X1_RGBA_BASE64} from "./helpers/test-png-samples.ts";

const PNG = Buffer.from(PNG_1X1_RGBA_BASE64, "base64");
let browser: Browser;
let context: BrowserContext;
let page: Page;
let server: ReturnType<typeof Bun.serve>;
let root: string;
let directory: string;
let board: {id: string; url: string};

beforeAll(async () => {
    browser = await chromium.launch({headless: true, env: resolveBrowserLaunchEnv(), executablePath: resolveBrowserExecutablePath()});
});

afterAll(async () => {
    await browser?.close();
});

beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "parax-board-browser-"));
    directory = join(root, "projects/fixture/designs/checkout-20260908");
    mkdirSync(directory, {recursive: true});
    const images = ["A", "B", "C"].map((label) => {
        const path = join(directory, `variant-${label}.png`);
        writeFileSync(path, PNG);
        return path;
    });
    const html = join(directory, "design-board.html");
    writeFileSync(html, generateDesignBoardHtml(images));
    const runtime = createDesignDaemonRuntime({runtimeVersion: "test-version"});
    server = Bun.serve({hostname: "127.0.0.1", port: 0, fetch: runtime.fetch});
    const published = await fetch(`http://127.0.0.1:${server.port}/api/boards`, {
        method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({html}),
    });
    expect(published.status).toBe(200);
    board = await published.json() as typeof board;
    context = await browser.newContext();
    context.setDefaultTimeout(2000);
    page = await context.newPage();
    await page.goto(board.url);
});

afterEach(async () => {
    try {
        await context?.close();
    } finally {
        await server?.stop(true);
        if (root) {
            rmSync(root, {recursive: true, force: true});
        }
    }
});

/**
 * 等待页面显示指定反馈结果
 * @param target 待检查页面
 * @param text 服务端结果对应的提示
 */
async function waitForStatus(target: Page, text: string): Promise<void> {
    await target.waitForFunction(`document.getElementById("status").textContent.includes(${JSON.stringify(text)})`);
}

describe("design board browser feedback", () => {
    test("enables final submission after a choice and disables inputs only after acknowledgement", async () => {
        expect(await page.locator("#submit").isDisabled()).toBe(true);
        await page.locator('[data-view="grid"]').click();
        expect(await page.locator(".variants").getAttribute("class")).toContain("grid");
        await page.locator('[data-view="large"]').click();
        expect(await page.locator(".variants").getAttribute("class")).not.toContain("grid");
        await page.locator('input[value="B"]').check();
        expect(await page.locator("#submit").isEnabled()).toBe(true);
        await page.locator('[data-variant="B"] .star[data-rating="5"]').click();
        await page.locator('[data-variant="B"] .comment').fill("Keep the navigation");
        await page.locator("#overall").fill("Ship B");
        let release!: () => void;
        let arrived!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const request = new Promise<void>((resolve) => { arrived = resolve; });
        await page.route("**/api/feedback", async (route) => {
            arrived();
            await gate;
            await route.continue();
        });
        try {
            await page.locator("#submit").click();
            await request;
            expect(await page.locator("#overall").isEnabled()).toBe(true);
            expect(await page.locator("#status").textContent()).not.toContain("Feedback submitted");
        } finally {
            release();
        }
        await waitForStatus(page, "Feedback submitted");
        expect(await page.locator("#overall").isDisabled()).toBe(true);
        expect(readDesignFeedback(directory, board.id)).toEqual({
            preferred: "B", ratings: {A: 0, B: 5, C: 0}, comments: {B: "Keep the navigation"}, overall: "Ship B",
            regenerated: false, boardId: board.id, publishedAt: expect.any(String),
        });
    });

    test.each(["different", "match", "custom", "more_like_C"])("saves regeneration without a preferred choice: %s", async (action) => {
        if (action === "custom") {
            await page.locator("#custom").fill("Use a simpler header");
        } else if (action !== "more_like_C") {
            await page.locator(`[data-action="${action}"]`).click();
        }
        await page.locator(action === "more_like_C" ? '.more[data-variant="C"]' : "#regenerate").click();
        await waitForStatus(page, "Generating new designs");
        expect(await page.locator("#feedback-controls").isVisible()).toBe(false);
        expect(readDesignFeedback(directory, board.id)).toEqual({
            preferred: null, ratings: {A: 0, B: 0, C: 0}, comments: {}, overall: null,
            regenerated: true, regenerateAction: action === "custom" ? "Use a simpler header" : action,
            boardId: board.id, publishedAt: expect.any(String),
        });
    });

    test.each(([["C", "A"], ["H", "G", "F", "E", "D", "C", "B", "A"]] as const).map((labels) => [labels] as const))("retains original labels through regeneration, reload and final approval: %j", async (labels) => {
        const images = labels.map((label) => {
            const path = join(directory, `variant-${label}.png`);
            writeFileSync(path, Buffer.concat([PNG, Buffer.from(label)]));
            return path;
        });
        const html = join(directory, "design-board.html");
        writeFileSync(html, generateDesignBoardHtml(images));
        const reloaded = await fetch(`${board.url}api/reload`, {
            method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({html}),
        });
        expect(await reloaded.json()).toEqual({reloaded: true});
        await page.reload();
        expect(await page.locator("article.variant").evaluateAll((cards) => cards.map((card) => card.getAttribute("data-variant")))).toEqual([...labels]);
        await page.locator('[data-view="grid"]').click();
        for (const label of labels) {
            const image = page.locator(`article[data-variant="${label}"] img`);
            expect(await image.isVisible()).toBe(true);
            expect(await image.getAttribute("src")).toBe(`data:image/png;base64,${Buffer.concat([PNG, Buffer.from(label)]).toString("base64")}`);
        }
        const preferred = labels[0]!;
        await page.locator(`.more[data-variant="${preferred}"]`).click();
        await waitForStatus(page, "Generating new designs");
        const ratings = Object.fromEntries(labels.map((label) => [label, 0]));
        expect(readDesignFeedback(directory, board.id)).toEqual({preferred: null, ratings, comments: {}, overall: null, regenerated: true, regenerateAction: `more_like_${preferred}`, boardId: board.id, publishedAt: expect.any(String)});
        expect(clearPendingFeedback(directory, board.id)).toBe(true);
        const navigation = page.waitForEvent("load");
        expect((await fetch(`${board.url}api/reload`, {
            method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({html}),
        })).status).toBe(200);
        await navigation;
        expect(page.url()).toBe(board.url);
        await page.locator(`input[value="${preferred}"]`).check();
        await page.locator(`article[data-variant="${preferred}"] .star[data-rating="5"]`).click();
        await page.locator(`article[data-variant="${preferred}"] .comment`).fill(`Keep ${preferred}`);
        await page.locator("#submit").click();
        await waitForStatus(page, "Feedback submitted");
        expect(readDesignFeedback(directory, board.id)).toEqual({preferred, ratings: {...ratings, [preferred]: 5}, comments: {[preferred]: `Keep ${preferred}`}, overall: null, regenerated: false, boardId: board.id, publishedAt: expect.any(String)});
        const approval = writeDesignApproval(directory, {approved_variant: preferred, feedback: `Keep ${preferred}`, screen: "Checkout"}, "main");
        expect(readDesignApproval(directory)).toEqual(approval);
        expect(readFileSync(join(directory, `variant-${approval.approved_variant}.png`))).toEqual(Buffer.concat([PNG, Buffer.from(preferred)]));
    });

    test.each([false, true])("shows done-board rejection without success or regeneration: %s", async (regenerated) => {
        const other = await context.newPage();
        await other.goto(board.url);
        await page.locator('input[value="A"]').check();
        await page.locator("#submit").click();
        await waitForStatus(page, "Feedback submitted");
        const saved = readDesignFeedback(directory, board.id);
        expect(saved).toMatchObject({boardId: board.id, preferred: "A", regenerated: false});
        await other.locator('input[value="C"]').check();
        await other.locator("#overall").fill("Prefer C now");
        const response = other.waitForResponse("**/api/feedback");
        await other.locator(regenerated ? ".more[data-variant='C']" : "#submit").click();
        expect((await response).status()).toBe(409);
        await waitForStatus(other, "This Board has already received a final choice.");
        expect(await other.locator("#status").textContent()).not.toMatch(/Feedback submitted|Generating new designs/);
        expect(await other.locator("#feedback-controls").isVisible()).toBe(true);
        expect(await other.locator("#feedback-copy").isVisible()).toBe(true);
        expect(JSON.parse(await other.locator("#feedback-copy").innerText())).toEqual({
            preferred: "C", ratings: {A: 0, B: 0, C: 0}, comments: {}, overall: "Prefer C now", regenerated,
            ...(regenerated ? {regenerateAction: "more_like_C"} : {}),
        });
        expect(readDesignFeedback(directory, board.id)).toEqual(saved);
        expect(clearPendingFeedback(directory, board.id)).toBe(false);
    });

    test.each(["write-failure", "unconfirmed"])("preserves copyable input when feedback is not acknowledged: %s", async (failure) => {
        const text = '<script>throw new Error("not data")</script>';
        await page.locator("#overall").fill(text);
        if (failure === "write-failure") {
            await page.route("**/api/feedback", (route) => route.fulfill({status: 500, json: {error: "Cannot write feedback: EACCES"}}));
        } else {
            await page.route("**/api/feedback", async (route) => {
                await route.fetch();
                await route.abort("failed");
            });
        }
        await page.locator(".more[data-variant='A']").click();
        await waitForStatus(page, "Copy your feedback");
        expect(await page.locator("#status").textContent()).not.toMatch(/Feedback submitted|Generating new designs/);
        expect(await page.locator("#feedback-controls").isVisible()).toBe(true);
        expect(await page.locator("#overall").isEnabled()).toBe(true);
        expect(await page.locator("#feedback-copy").isVisible()).toBe(true);
        expect(JSON.parse(await page.locator("#feedback-copy").innerText())).toEqual({
            preferred: null, ratings: {A: 0, B: 0, C: 0}, comments: {}, overall: text,
            regenerated: true, regenerateAction: "more_like_A",
        });
        expect(await page.locator("#feedback-copy script").count()).toBe(0);
        expect(clearPendingFeedback(directory, board.id)).toBe(failure === "unconfirmed");
    });

    test("reloads the same URL with new image bytes when progress returns serving", async () => {
        await page.locator("#regenerate").click();
        await waitForStatus(page, "Generating new designs");
        const image = join(directory, "variant-A.png");
        const updated = Buffer.concat([PNG, Buffer.from("second round")]);
        writeFileSync(image, updated);
        const html = join(directory, "design-board.html");
        writeFileSync(html, generateDesignBoardHtml([image, join(directory, "variant-B.png"), join(directory, "variant-C.png")]));
        const navigation = page.waitForEvent("load");
        const result = await fetch(`${board.url}api/reload`, {
            method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({html}),
        });
        expect(await result.json()).toEqual({reloaded: true});
        await navigation;
        expect(page.url()).toBe(board.url);
        expect(await page.locator('[data-variant="A"] img').getAttribute("src")).toBe(`data:image/png;base64,${updated.toString("base64")}`);
        expect(await page.locator("#feedback-controls").isVisible()).toBe(true);
        expect(await page.locator("#submit").isDisabled()).toBe(true);
    });

    test.each(["timeout", "connection"])("stops progress polling on %s", async (failure) => {
        let polls = 0;
        await page.route("**/api/progress", async (route) => {
            polls++;
            if (failure === "connection") {
                await route.abort("failed");
            } else {
                await route.fulfill({json: {status: "regenerating"}});
            }
        });
        await page.clock.install({time: "2024-01-01T00:00:00Z"});
        await page.clock.pauseAt("2024-01-02T00:00:00Z");
        await page.locator("#regenerate").click();
        await waitForStatus(page, "Generating new designs");
        if (failure === "timeout") {
            for (let tick = 1; tick < 150; tick++) {
                const response = page.waitForResponse("**/api/progress");
                await page.clock.runFor(2000);
                await response;
            }
            expect(await page.locator("#status").textContent()).toContain("Generating new designs");
        }
        await page.clock.runFor(2000);
        await waitForStatus(page, failure === "timeout" ? "Timed out" : "Connection lost");
        expect(polls).toBe(failure === "timeout" ? 149 : 1);
        await page.clock.runFor(10_000);
        expect(polls).toBe(failure === "timeout" ? 149 : 1);
        expect(page.url()).toBe(board.url);
    }, 20_000);
});
