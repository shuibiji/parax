/**
 * @fileoverview 验证图片尺寸、格式和 SHA-256 身份读取
 *
 * Tier: gate · Cost: free · Method: real image headers and SHA-256 identity checks.
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {readImageMetadata} from "../lib/image-metadata.ts";

const PNG_1X1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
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
    test("reads the real PNG dimensions and a stable SHA-256 identity", () => {
        const path = join(fixture(), "target.png");
        writeFileSync(path, PNG_1X1);

        const first = readImageMetadata(path);
        const second = readImageMetadata(path);
        expect(first).toEqual({
            mimeType: "image/png",
            width: 1,
            height: 1,
            sha256: "b259677d40e7345d4076ebdc413f4775472e9098f4fba0024aff5451d595c4e3",
        });
        expect(second).toEqual(first);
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

    test("rejects a signature-only PNG whose IHDR is missing", () => {
        const path = join(fixture(), "truncated.png");
        writeFileSync(path, PNG_1X1.subarray(0, 16));
        expect(() => readImageMetadata(path)).toThrow(/PNG|IHDR|truncated|image/i);
    });

    test("rejects unsupported bytes regardless of the filename extension", () => {
        const path = join(fixture(), "fake.png");
        writeFileSync(path, "not an image");
        expect(() => readImageMetadata(path)).toThrow(/unsupported|image/i);
    });
});
