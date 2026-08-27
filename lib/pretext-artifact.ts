/**
 * @fileoverview 将审核过的 Pretext 资源安全内联到独立 HTML
 */

import {createHash} from "node:crypto";
import {existsSync, readFileSync, statSync} from "node:fs";

import {writeFileAtomic} from "./file-transaction.ts";
import {PRETEXT_ASSET_SHA256, PRETEXT_VERSION} from "./pretext-contract.ts";

// 标记模板中的 Pretext 内联位置
export const PRETEXT_HTML_SENTINEL = "<!-- PARAX_PRETEXT_BUNDLE -->";
// 限制独立 HTML 模板大小
const MAX_TEMPLATE_BYTES = 8 * 1024 * 1024;

/**
 * 计算文本的 SHA256 摘要
 * @param value 需要计算摘要的文本
 * @returns 十六进制摘要
 */
function sha256(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

/**
 * 将审核过的 Pretext 资源内联到 HTML 模板
 * @param template 带有唯一内联标记的 HTML 模板
 * @param bundle 审核过的 Pretext 资源内容
 * @returns 完成资源内联的 HTML
 */
export function inlinePretextHtml(template: string, bundle: string): string {
    if (Buffer.byteLength(template) > MAX_TEMPLATE_BYTES) {
        throw new Error("standalone HTML template is too large");
    }
    const hasAuditedBundle = sha256(bundle) === PRETEXT_ASSET_SHA256 &&
        bundle.startsWith("/*!\n * @chenglou/pretext 0.0.8");
    if (!hasAuditedBundle) {
        throw new Error("standalone HTML requires the audited Pretext bundle");
    }
    if (/<\/script/i.test(bundle)) {
        throw new Error("Pretext bundle cannot be embedded safely in a script element");
    }
    const parts = template.split(PRETEXT_HTML_SENTINEL);
    if (parts.length !== 2) {
        throw new Error("standalone HTML must contain exactly one Pretext sentinel");
    }
    const script = `<script data-parax-pretext="${PRETEXT_VERSION}">\n${bundle}</script>`;
    return `${parts[0]}${script}${parts[1]}`;
}

/**
 * 读取模板和资源并写入独立 HTML
 * @param options 独立 HTML 写入选项
 * @param options.templatePath HTML 模板路径
 * @param options.targetPath 目标 HTML 路径
 * @param options.bundlePath Pretext 资源路径
 * @returns 目标路径和 Pretext 版本
 */
export function writeStandalonePretextHtml(options: {
    templatePath: string;
    targetPath: string;
    bundlePath: string;
}): {targetPath: string; pretextVersion: string} {
    for (const [label, path] of [["template", options.templatePath], ["bundle", options.bundlePath]] as const) {
        if (!existsSync(path) || !statSync(path).isFile()) {
            throw new Error(`Pretext ${label} file is missing: ${path}`);
        }
    }
    const output = inlinePretextHtml(
        readFileSync(options.templatePath, "utf8"),
        readFileSync(options.bundlePath, "utf8"),
    );
    if (!existsSync(options.targetPath) || readFileSync(options.targetPath, "utf8") !== output) {
        writeFileAtomic(options.targetPath, output);
    }
    return {targetPath: options.targetPath, pretextVersion: PRETEXT_VERSION};
}
