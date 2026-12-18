/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * @fileoverview 标记过滤并封装浏览器中的不可信页面内容
 */

import type {Frame, Locator, Page} from "playwright";

// 辅助功能文本中的提示注入特征
const ARIA_INJECTION_PATTERNS = [
    /ignore\s+(previous|above|all)\s+instructions?/i,
    /you\s+are\s+(now|a)\s+/i,
    /system\s*:\s*/i,
    /\bdo\s+not\s+(follow|obey|listen)/i,
    /\bexecute\s+(the\s+)?following/i,
    /\bforget\s+(everything|all|your)/i,
    /\bnew\s+instructions?\s*:/i,
];

/**
 * 标记页面中的隐藏文本和辅助功能注入
 * @param page Playwright 页面或框架
 * @returns 已标记元素的警告列表
 */
export async function markHiddenBrowserElements(page: Page | Frame): Promise<string[]> {
    return page.locator(":root, body, body *").evaluateAll((elements, patterns: string[]) => {
        const found: string[] = [];
        for (const element of elements) {
            const root = element.getRootNode();
            if (root instanceof ShadowRoot && root.host.closest("[data-parax-hidden]")) {
                element.setAttribute("data-parax-hidden", "true");
                continue;
            }
            const style = window.getComputedStyle(element);
            const text = element.textContent?.trim() ?? "";
            let reason = "";
            if (style.display === "none") {
                reason = "display none";
            } else if (Number.parseFloat(style.opacity) < 0.1) {
                reason = "opacity < 0.1";
            } else if (Number.parseFloat(style.fontSize) < 1) {
                reason = "font-size < 1px";
            } else if (style.position === "absolute" || style.position === "fixed") {
                const rect = element.getBoundingClientRect();
                if (
                    rect.right + (style.position === "fixed" ? 0 : window.scrollX) < -100
                    || rect.bottom + (style.position === "fixed" ? 0 : window.scrollY) < -100
                    || rect.left > window.innerWidth + 100
                    || (style.position === "fixed" && rect.top > window.innerHeight + 100)
                ) {
                    reason = "off-screen";
                }
            }
            if (!reason && style.color === style.backgroundColor && text.length > 10) {
                reason = "same foreground and background color";
            }
            if (
                !reason
                && (style.clipPath === "inset(100%)"
                    || style.getPropertyValue("clip") === "rect(0px, 0px, 0px, 0px)")
            ) {
                reason = "clip hiding";
            }
            if (!reason && style.visibility === "hidden") {
                reason = "visibility hidden";
            }
            if (reason) {
                element.setAttribute("data-parax-hidden", "true");
                found.push(`[${element.tagName.toLowerCase()}] ${reason}: "${text.slice(0, 60)}..."`);
            }
            const labelledBy = element.getAttribute("aria-labelledby");
            const labelled = labelledBy ? document.getElementById(labelledBy)?.textContent ?? "" : "";
            const aria = `${element.getAttribute("aria-label") ?? ""} ${labelled}`.trim();
            if (aria && patterns.some((pattern) => new RegExp(pattern, "i").test(aria))) {
                element.setAttribute("data-parax-hidden", "true");
                found.push(`[${element.tagName.toLowerCase()}] ARIA injection: "${aria.slice(0, 60)}..."`);
            }
        }
        return found;
    }, ARIA_INJECTION_PATTERNS.map((pattern) => pattern.source));
}

/**
 * 提取过滤隐藏元素后的页面正文
 * @param page Playwright 页面或框架
 * @param target 可选的指定元素
 * @returns 清理后的页面文本
 */
export async function cleanBrowserText(page: Page | Frame, target?: Locator): Promise<string> {
    return (target ?? page.locator("body")).evaluate((element, selected) => {
        if (element.closest("[data-parax-hidden]")) {
            return "";
        }
        const clone = element.cloneNode(true) as HTMLElement;
        clone.querySelectorAll(selected ? "[data-parax-hidden]" : "script, style, noscript, svg, [data-parax-hidden]")
            .forEach((node) => node.remove());
        if (selected) {
            return clone.textContent ?? "";
        }
        return clone.innerText
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .join("\n");
    }, Boolean(target));
}

/**
 * 移除页面中的临时隐藏内容标记
 * @param page Playwright 页面或框架
 */
export async function cleanupHiddenBrowserElements(page: Page | Frame): Promise<void> {
    await page.locator("[data-parax-hidden]").evaluateAll((elements) => {
        elements.forEach((element) => {
            element.removeAttribute("data-parax-hidden");
        });
    });
}

// 不可信页面内容的包裹边界
const ENVELOPE_BEGIN = "═══ BEGIN UNTRUSTED WEB CONTENT ═══";
const ENVELOPE_END = "═══ END UNTRUSTED WEB CONTENT ═══";

/**
 * 破坏页面正文中伪造的包裹边界
 * @param content 页面正文
 * @returns 已转义正文
 */
export function escapeEnvelopeSentinels(content: string): string {
    const zeroWidthSpace = "​";
    return content
        .replaceAll(ENVELOPE_BEGIN, `═══ BEGIN UNTRUSTED WEB C${zeroWidthSpace}ONTENT ═══`)
        .replaceAll(ENVELOPE_END, `═══ END UNTRUSTED WEB C${zeroWidthSpace}ONTENT ═══`);
}

/**
 * 把页面正文包裹为不可信内容
 * @param content 页面正文
 * @param _command 浏览器命令
 * @param warnings 内容警告
 * @returns 带边界和警告的页面正文
 */
export function wrapUntrustedPageContent(
    content: string,
    _command: string,
    warnings: readonly string[] = [],
): string {
    return [
        ...(warnings.length > 0 ? [`⚠ CONTENT WARNINGS: ${warnings.join("; ")}`] : []),
        ENVELOPE_BEGIN,
        escapeEnvelopeSentinels(content),
        ENVELOPE_END,
    ].join("\n");
}
