/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import {randomBytes} from "node:crypto";
import type {Frame, Page} from "playwright";

let sessionMarker: string | null = null;

function marker(): string {
    sessionMarker ??= randomBytes(3).toString("base64").slice(0, 4);
    return sessionMarker;
}

export function getBrowserSessionMarker(): string {
    return marker();
}

export function resetBrowserSessionMarker(): void {
    sessionMarker = null;
}

export function datamarkBrowserContent(content: string): string {
    const tag = marker().split("").map((value) => `​${value}`).join("");
    let sentence = 0;
    return content.replace(/(\. )/g, (match) => {
        sentence += 1;
        return sentence % 3 === 0 ? `${match}${tag}` : match;
    });
}

const ARIA_INJECTION_PATTERNS = [
    /ignore\s+(previous|above|all)\s+instructions?/i,
    /you\s+are\s+(now|a)\s+/i,
    /system\s*:\s*/i,
    /\bdo\s+not\s+(follow|obey|listen)/i,
    /\bexecute\s+(the\s+)?following/i,
    /\bforget\s+(everything|all|your)/i,
    /\bnew\s+instructions?\s*:/i,
];

export async function markHiddenBrowserElements(page: Page | Frame): Promise<string[]> {
    return page.evaluate((patterns: string[]) => {
        const found: string[] = [];
        for (const element of document.querySelectorAll("body *")) {
            if (!(element instanceof HTMLElement)) {continue;}
            const style = window.getComputedStyle(element);
            const text = element.textContent?.trim() ?? "";
            if (!text) {continue;}
            let reason = "";
            if (Number.parseFloat(style.opacity) < 0.1) {
                reason = "opacity < 0.1";
            } else if (Number.parseFloat(style.fontSize) < 1) {
                reason = "font-size < 1px";
            } else if (style.position === "absolute" || style.position === "fixed") {
                const rect = element.getBoundingClientRect();
                if (rect.right < -100 || rect.bottom < -100
                    || rect.left > window.innerWidth + 100 || rect.top > window.innerHeight + 100) {
                    reason = "off-screen";
                }
            }
            if (!reason && style.color === style.backgroundColor && text.length > 10) {
                reason = "same foreground and background color";
            }
            if (!reason && (style.clipPath === "inset(100%)"
                || style.clip === "rect(0px, 0px, 0px, 0px)")) {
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

export async function cleanBrowserText(page: Page | Frame): Promise<string> {
    return page.evaluate(() => {
        if (!document.body) {return "";}
        const clone = document.body.cloneNode(true) as HTMLElement;
        clone.querySelectorAll("script, style, noscript, svg, [data-parax-hidden]")
            .forEach((element) => element.remove());
        return clone.innerText
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .join("\n");
    });
}

export async function cleanupHiddenBrowserElements(page: Page | Frame): Promise<void> {
    await page.evaluate(() => {
        document.querySelectorAll("[data-parax-hidden]").forEach((element) => {
            element.removeAttribute("data-parax-hidden");
        });
    });
}

const ENVELOPE_BEGIN = "═══ BEGIN UNTRUSTED WEB CONTENT ═══";
const ENVELOPE_END = "═══ END UNTRUSTED WEB CONTENT ═══";

export function escapeEnvelopeSentinels(content: string): string {
    const zwsp = "​";
    return content
        .replaceAll(ENVELOPE_BEGIN, `═══ BEGIN UNTRUSTED WEB C${zwsp}ONTENT ═══`)
        .replaceAll(ENVELOPE_END, `═══ END UNTRUSTED WEB C${zwsp}ONTENT ═══`);
}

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

export interface BrowserContentFilterResult {
    safe: boolean;
    warnings: string[];
    blocked?: boolean;
    message?: string;
}

export type BrowserContentFilter = (
    content: string,
    url: string,
    command: string,
) => BrowserContentFilterResult;

const filters: BrowserContentFilter[] = [];

export function registerBrowserContentFilter(filter: BrowserContentFilter): void {
    filters.push(filter);
}

export function clearBrowserContentFilters(): void {
    filters.length = 0;
}

export function browserContentFilterMode(): "off" | "warn" | "block" {
    const mode = process.env.PARAX_BROWSER_CONTENT_FILTER?.toLowerCase();
    return mode === "off" || mode === "block" ? mode : "warn";
}

export function runBrowserContentFilters(
    content: string,
    url: string,
    command: string,
): BrowserContentFilterResult {
    const mode = browserContentFilterMode();
    if (mode === "off") {return {safe: true, warnings: []};}
    const warnings: string[] = [];
    for (const filter of filters) {
        const result = filter(content, url, command);
        if (!result.safe) {warnings.push(...result.warnings);}
    }
    if (mode === "block" && warnings.length > 0) {
        return {safe: false, warnings, blocked: true, message: `Content blocked: ${warnings.join("; ")}`};
    }
    return {safe: warnings.length === 0, warnings};
}

const BLOCKLIST_DOMAINS = [
    "requestbin.com",
    "pipedream.com",
    "webhook.site",
    "hookbin.com",
    "requestcatcher.com",
    "burpcollaborator.net",
    "interact.sh",
    "canarytokens.com",
    "ngrok.io",
    "ngrok-free.app",
];

export function browserUrlBlocklistFilter(
    content: string,
    url: string,
    _command: string,
): BrowserContentFilterResult {
    const warnings: string[] = [];
    const normalizedUrl = url.toLowerCase();
    for (const domain of BLOCKLIST_DOMAINS) {
        if (normalizedUrl.includes(domain)) {
            warnings.push(`Page URL matches blocklisted domain: ${domain}`);
        }
    }
    for (const found of content.match(/https?:\/\/[^\s"'<>]+/gi) ?? []) {
        const normalized = found.toLowerCase();
        const domain = BLOCKLIST_DOMAINS.find((candidate) => normalized.includes(candidate));
        if (domain) {warnings.push(`Content contains blocklisted URL: ${found.slice(0, 100)}`);}
    }
    return {safe: warnings.length === 0, warnings};
}

registerBrowserContentFilter(browserUrlBlocklistFilter);
