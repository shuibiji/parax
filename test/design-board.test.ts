/**
 * @fileoverview 验证设计对比板的自包含页面和固定反馈结构
 */
import {afterEach, describe, expect, spyOn, test} from "bun:test";
import fs, {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {generateDesignBoardHtml} from "../lib/design/design-board.ts";
import {parseDesignFeedback} from "../lib/design/design-records.ts";
import {PNG_1X1_RGBA_BASE64} from "./helpers/test-png-samples.ts";

const TINY_PNG = Buffer.from(PNG_1X1_RGBA_BASE64, "base64");
const dirs: string[] = [];

/**
 * 创建指定标签的方案图片
 * @param labels 本次使用的原标签
 */
function fixture(labels = ["A", "B", "C"]): string[] {
    const dir = mkdtempSync(join(tmpdir(), "parax-design-board-"));
    dirs.push(dir);
    return labels.map((label) => {
        const image = join(dir, `variant-${label}.png`);
        writeFileSync(image, Buffer.concat([TINY_PNG, Buffer.from(label)]));
        return image;
    });
}

/**
 * 核对每张卡片的标签和内嵌图片
 * @param html 看板正文
 * @param images 按展示顺序传入的图片
 */
function expectCards(html: string, images: string[]) {
    const cards = Array.from(html.matchAll(/<article class="variant" data-variant="([^"]*)">[\s\S]*?<\/article>/g),
        ([card, label]) => [label, card.match(/<img src="data:image\/png;base64,([^"]+)"/)?.[1]]);
    expect(cards).toEqual(images.map((path) => [
        path.match(/variant-([A-H])\.png$/)![1], fs.readFileSync(path, "base64"),
    ]));
}

/**
 * 构建已选择方案的正式反馈
 */
function feedback() {
    return {preferred: "B", ratings: {A: 0, B: 5, C: 0}, comments: {B: "Clear"}, overall: "Use B", regenerated: false} as const;
}

afterEach(() => {
    for (const directory of dirs.splice(0)) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("design comparison board", () => {
    test("embeds all three images and exposes the complete comparison controls", () => {
        const images = fixture();
        const html = generateDesignBoardHtml(images);
        expectCards(html, images);
        for (const label of ["A", "B", "C"]) {
            expect(html).toContain(`Option ${label}`);
        }
        expect(html.match(/data:image\/png;base64,/g)).toHaveLength(3);
        for (const label of ["Large", "Grid", "More like this", "Totally different", "Match my design", "Take my feedback and continue →"]) {
            expect(html).toContain(label);
        }
        expect(html).toContain("./api/feedback");
        expect(html).toContain("./api/progress");
        expect(html).toContain("regenerateAction");
        expect(html).toEndWith("\n");
        expect(html).not.toEndWith("\n\n");
        expect(html).not.toContain("\r");
        expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=/i);
    });

    test("reads each PNG once and embeds exactly those bytes", () => {
        const images = fixture(["A", "C"]);
        const bytes = images.map((image) => Buffer.concat([TINY_PNG, Buffer.from(image)]));
        images.forEach((image, index) => writeFileSync(image, bytes[index]!));
        const read = spyOn(fs, "readFileSync");
        try {
            const html = generateDesignBoardHtml(images);
            expect(read.mock.calls.map(([file]) => file)).toEqual(images);
            expect([...html.matchAll(/src="data:image\/png;base64,([^"]+)"/g)].map(match => match[1]))
                .toEqual(bytes.map(image => image.toString("base64")));
        } finally {
            read.mockRestore();
        }
    });

    test.each(Array.from({length: 8}, (_, index) => index + 1))("embeds %i original labels and preserves their feedback keys", (count) => {
        const labels = (["A", "B", "C", "D", "E", "F", "G", "H"] as const).slice(0, count);
        const images = fixture(labels);
        const html = generateDesignBoardHtml(images);
        expectCards(html, images);
        expect(html.match(/data:image\/png;base64,/g)).toHaveLength(count);
        const input = {preferred: labels.at(-1)!, ratings: Object.fromEntries(labels.map((label) => [label, 0])), comments: {}, overall: null, regenerated: false} as const;
        expect(parseDesignFeedback(input)).toEqual(input);
    });

    test("keeps C attached to its image when order changes or B is omitted", () => {
        const [a, b, c] = fixture();
        for (const images of [[c!, a!, b!], [a!, c!]]) {
            const html = generateDesignBoardHtml(images);
            expectCards(html, images);
        }
        const input = {preferred: "C", ratings: {A: 0, C: 5}, comments: {C: "Keep C"}, overall: null, regenerated: false} as const;
        expect(parseDesignFeedback(input)).toEqual(input);
        expect(parseDesignFeedback({...input, preferred: null, regenerated: true, regenerateAction: "more_like_C"})).toMatchObject({ratings: {A: 0, C: 5}});
    });

    test("rejects empty, duplicate, out-of-range and non-PNG image lists", () => {
        const [a, b, c] = fixture();
        const countError = "design board requires one to eight images";
        expect(() => generateDesignBoardHtml([])).toThrow(countError);
        expect(() => generateDesignBoardHtml(fixture([..."ABCDEFGHI"]))).toThrow(countError);
        expect(() => generateDesignBoardHtml([a!, a!, c!])).toThrow("design board image labels must be distinct");
        for (const label of ["I", "a", "current"]) {
            const images = fixture([label]);
            expect(() => generateDesignBoardHtml(images)).toThrow(`design board image must be named variant-<A-H>.png: ${images[0]}`);
        }
        const zeroWidth = Buffer.from(TINY_PNG);
        zeroWidth.writeUInt32BE(0, 16);
        const invalidHeader = Buffer.from(TINY_PNG);
        invalidHeader[12] = 0xc9;
        const jpeg = Buffer.from("ffd8ffc00011080003000203011100021100031100ffd9", "hex");
        for (const bytes of [TINY_PNG.subarray(0, 23), zeroWidth, invalidHeader, jpeg]) {
            writeFileSync(b!, bytes);
            expect(() => generateDesignBoardHtml([b!])).toThrow(`design board image must be a valid PNG: ${b}`);
        }
        writeFileSync(b!, Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"));
        expect(() => generateDesignBoardHtml([a!, b!, c!])).toThrow(`design board image must be a valid PNG: ${b}`);
        rmSync(b!);
        fs.mkdirSync(b!);
        expect(() => generateDesignBoardHtml([b!])).toThrow(`image path is not a file: ${b}`);
    });

    test("feedback accepts partial ratings and preserves original A-H labels", () => {
        const input = {preferred: "C", ratings: {A: 0}, comments: {C: "Keep C"}, overall: null, regenerated: false} as const;
        expect(parseDesignFeedback(input)).toEqual(input);
        const regenerate = {...input, preferred: null, ratings: {}, regenerated: true, regenerateAction: "more_like_C"} as const;
        expect(parseDesignFeedback(regenerate)).toEqual(regenerate);
        for (const invalid of [
            {...input, preferred: "I"}, {...input, ratings: {I: 5}}, {...input, comments: {I: "Invalid label"}},
            {...input, preferred: "a"}, {...input, ratings: {a: 5}}, {...regenerate, regenerateAction: "more_like_I"},
        ]) {
            expect(() => parseDesignFeedback(invalid)).toThrow();
        }
    });

    test("accepts all three ratings including zero for unrated variants", () => {
        expect(parseDesignFeedback(feedback())).toEqual(feedback());
    });

    test("accepts regeneration before a preferred variant has been selected", () => {
        const input = {...feedback(), preferred: null, regenerated: true as const, regenerateAction: "more_like_C"};
        expect(parseDesignFeedback(input)).toEqual(input);
    });

    test("rejects invalid ratings, empty text, missing choices and unexpected feedback fields", () => {
        for (const invalid of [
            {...feedback(), ratings: null},
            {...feedback(), ratings: {A: 0, B: 6, C: 0}},
            {...feedback(), comments: {B: ""}},
            {...feedback(), overall: ""},
            {...feedback(), preferred: null},
            {...feedback(), regenerated: true},
            {...feedback(), extra: true},
        ]) {
            expect(() => parseDesignFeedback(invalid)).toThrow();
        }
    });

    test("preserves user-authored comments as data", () => {
        const text = "<script>doNotExecute()</script>";
        const input = {...feedback(), comments: {B: text}, overall: text};
        expect(parseDesignFeedback(input)).toEqual(input);
    });
});
