/**
 * @fileoverview 读取图片格式尺寸和内容摘要
 */

import {createHash} from "node:crypto";
import {readFileSync, statSync} from "node:fs";

// 支持读取的图片媒体类型
export type SupportedImageMimeType = "image/png" | "image/jpeg" | "image/webp";

/**
 * 图片文件的稳定元数据
 */
export interface ImageMetadata {
    mimeType: SupportedImageMimeType;
    width: number;
    height: number;
    sha256: string;
}

// PNG 文件签名
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// 携带 JPEG 尺寸信息的帧起始标记
const JPEG_SOF = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
    0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/**
 * 校验并返回图片尺寸
 * @param width 图片宽度
 * @param height 图片高度
 * @param type 图片类型名称
 * @returns 图片尺寸
 */
function dimensions(width: number, height: number, type: string): {width: number; height: number} {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw new Error(`invalid ${type} image dimensions`);
    }
    return {width, height};
}

/**
 * 读取 PNG 图片尺寸
 * @param bytes 图片字节
 * @returns 图片尺寸或空值
 */
function pngDimensions(bytes: Buffer): {width: number; height: number} | null {
    if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        return null;
    }
    if (bytes.length < 24 || bytes.subarray(12, 16).toString("ascii") !== "IHDR") {
        throw new Error("invalid PNG image: IHDR is missing or truncated");
    }
    return dimensions(bytes.readUInt32BE(16), bytes.readUInt32BE(20), "PNG");
}

/**
 * 读取 JPEG 图片尺寸
 * @param bytes 图片字节
 * @returns 图片尺寸或空值
 */
function jpegDimensions(bytes: Buffer): {width: number; height: number} | null {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
        return null;
    }
    let offset = 2;
    while (offset < bytes.length) {
        while (offset < bytes.length && bytes[offset] === 0xff) {
            offset += 1;
        }
        if (offset >= bytes.length) {
            break;
        }
        const marker = bytes[offset++]!;
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
            continue;
        }
        if (offset + 2 > bytes.length) {
            break;
        }
        const length = bytes.readUInt16BE(offset);
        if (length < 2 || offset + length > bytes.length) {
            throw new Error("invalid JPEG image: truncated segment");
        }
        if (JPEG_SOF.has(marker)) {
            if (length < 7) {
                throw new Error("invalid JPEG image: truncated size segment");
            }
            return dimensions(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3), "JPEG");
        }
        offset += length;
    }
    throw new Error("invalid JPEG image: size segment is missing");
}

/**
 * 读取三字节小端整数
 * @param bytes 图片字节
 * @param offset 起始偏移量
 * @returns 无符号整数
 */
function uint24LE(bytes: Buffer, offset: number): number {
    return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
}

/**
 * 读取 WebP 图片尺寸
 * @param bytes 图片字节
 * @returns 图片尺寸或空值
 */
function webpDimensions(bytes: Buffer): {width: number; height: number} | null {
    if (
        bytes.length < 16
        || bytes.subarray(0, 4).toString("ascii") !== "RIFF"
        || bytes.subarray(8, 12).toString("ascii") !== "WEBP"
    ) {
        return null;
    }
    const kind = bytes.subarray(12, 16).toString("ascii");
    if (kind === "VP8X") {
        if (bytes.length < 30) {
            throw new Error("invalid WebP image: truncated VP8X header");
        }
        return dimensions(uint24LE(bytes, 24) + 1, uint24LE(bytes, 27) + 1, "WebP");
    }
    if (kind === "VP8L") {
        if (bytes.length < 25 || bytes[20] !== 0x2f) {
            throw new Error("invalid WebP image: truncated VP8L header");
        }
        const width = 1 + (bytes[21]! | ((bytes[22]! & 0x3f) << 8));
        const height = 1 + ((bytes[22]! >> 6) | (bytes[23]! << 2) | ((bytes[24]! & 0x0f) << 10));
        return dimensions(width, height, "WebP");
    }
    if (kind === "VP8 ") {
        if (bytes.length < 30 || !bytes.subarray(23, 26).equals(Buffer.from([0x9d, 0x01, 0x2a]))) {
            throw new Error("invalid WebP image: truncated VP8 header");
        }
        return dimensions(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff, "WebP");
    }
    throw new Error(`unsupported WebP image chunk: ${kind || "unknown"}`);
}

/**
 * 读取图片文件的类型尺寸和 SHA-256 摘要
 * @param path 图片文件路径
 * @returns 图片元数据
 */
export function readImageMetadata(path: string): ImageMetadata {
    if (!statSync(path).isFile()) {
        throw new Error(`image path is not a file: ${path}`);
    }
    const bytes = readFileSync(path);
    const png = pngDimensions(bytes);
    if (png) {
        return {...png, mimeType: "image/png", sha256: createHash("sha256").update(bytes).digest("hex")};
    }
    const jpeg = jpegDimensions(bytes);
    if (jpeg) {
        return {...jpeg, mimeType: "image/jpeg", sha256: createHash("sha256").update(bytes).digest("hex")};
    }
    const webp = webpDimensions(bytes);
    if (webp) {
        return {...webp, mimeType: "image/webp", sha256: createHash("sha256").update(bytes).digest("hex")};
    }
    throw new Error("unsupported or invalid image media bytes");
}
