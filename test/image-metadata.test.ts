/**
 * @fileoverview 验证图片格式和尺寸的读取
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {readImageMetadata} from "../lib/image-metadata.ts";
import {PNG_1X1_RGBA_BASE64} from "./helpers/test-png-samples.ts";

const PNG_1X1 = Buffer.from(PNG_1X1_RGBA_BASE64, "base64");
const roots: string[] = [];

/**
 * 创建图片元数据测试目录
 * @returns 临时目录
 */
function fixture(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-image-metadata-"));
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("image metadata", () => {
    test("reads the format and dimensions from the PNG header", () => {
        const path = join(fixture(), "target.png");
        writeFileSync(path, PNG_1X1);

        expect(readImageMetadata(path)).toEqual({
            mimeType: "image/png",
            width: 1,
            height: 1,
        });
    });

    test("reads JPEG and WebP dimensions from their real format headers", () => {
        const root = fixture();
        const jpegPath = join(root, "target.jpg");
        writeFileSync(jpegPath, Buffer.from([
            0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x03, 0x00, 0x02,
            0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xd9,
        ]));
        expect(readImageMetadata(jpegPath)).toMatchObject({mimeType: "image/jpeg", width: 2, height: 3});

        const webp = Buffer.alloc(30);
        webp.write("RIFF", 0, "ascii");
        webp.writeUInt32LE(22, 4);
        webp.write("WEBP", 8, "ascii");
        webp.write("VP8X", 12, "ascii");
        webp.writeUInt32LE(10, 16);
        webp[24] = 0x3f;
        webp[25] = 0x01;
        webp[27] = 0xc7;
        const webpPath = join(root, "target.webp");
        writeFileSync(webpPath, webp);
        expect(readImageMetadata(webpPath)).toMatchObject({mimeType: "image/webp", width: 320, height: 200});
    });

    test("rejects a PNG with a truncated IHDR", () => {
        const path = join(fixture(), "truncated.png");
        writeFileSync(path, PNG_1X1.subarray(0, 16));
        expect(() => readImageMetadata(path)).toThrow("invalid PNG image: IHDR is missing or truncated");
    });

    test("rejects unsupported bytes regardless of the filename extension", () => {
        const path = join(fixture(), "fake.png");
        writeFileSync(path, "not an image");
        expect(() => readImageMetadata(path)).toThrow("unsupported or invalid image media bytes");
    });
});
