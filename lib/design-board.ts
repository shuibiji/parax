/**
 * @fileoverview 校验设计反馈并生成本地设计评审页面
 */

import {readFileSync} from "node:fs";

import type {DesignFeedback, DesignVariant} from "./design-artifact.ts";

/**
 * 设计评审页面中的单个方案
 */
export interface DesignBoardVariant {
    label: string;
    imagePath: string;
    mimeType: DesignVariant["mimeType"];
}

/**
 * 设计评审页面生成选项
 */
export interface DesignBoardOptions {
    title: string;
    runId: string;
    revision: number;
    capabilityToken: string;
    variants: DesignBoardVariant[];
}

/**
 * 转义 HTML 文本
 * @param value 原始文本
 * @returns 转义后的文本
 */
function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;",
    }[character]!));
}

/**
 * 校验未知值为普通对象
 * @param value 待校验值
 * @param label 错误消息中的字段名
 * @returns 普通对象
 */
function asRecord(value: unknown, label: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`${label} must be an object`);
    }
    return value as Record<string, unknown>;
}

/**
 * 校验带长度上限的文本字段
 * @param value 待校验值
 * @param label 错误消息中的字段名
 * @param nullable 是否允许空值
 * @returns 已校验文本或空值
 */
function boundedText(value: unknown, label: string, nullable = false): string | null {
    if (nullable && value === null) {
        return null;
    }
    if (typeof value !== "string") {
        throw new Error(`${label} must be text`);
    }
    if (value.length > 20_000) {
        throw new Error(`${label} exceeds the text size limit`);
    }
    return value;
}

/**
 * 校验设计评审页面提交的反馈
 * @param value 待校验反馈
 * @param expected 当前运行编号修订号和方案标签
 * @returns 规范化设计反馈
 */
export function parseDesignFeedback(
    value: unknown,
    expected: {runId: string; revision: number; labels: readonly string[]},
): DesignFeedback {
    const input = asRecord(value, "feedback");
    if (input.runId !== expected.runId) {
        throw new Error("feedback run ID does not match this board");
    }
    if (input.revision !== expected.revision) {
        throw new Error("feedback revision is stale");
    }
    if (!(["submit", "regenerate", "remix"] as const).includes(input.action as never)) {
        throw new Error("feedback action must be submit, regenerate, or remix");
    }
    const labels = new Set(expected.labels);
    const preferred = input.preferred;
    if (preferred !== null && (typeof preferred !== "string" || !labels.has(preferred))) {
        throw new Error("preferred variant is not on this board");
    }

    const ratingsInput = asRecord(input.ratings, "ratings");
    const ratings: Record<string, number> = {};
    for (const [label, rating] of Object.entries(ratingsInput)) {
        if (!labels.has(label)) {
            throw new Error(`rating references unknown variant ${label}`);
        }
        if (!Number.isInteger(rating) || (rating as number) < 0 || (rating as number) > 5) {
            throw new Error(`rating for ${label} must be an integer from 0 to 5`);
        }
        ratings[label] = rating as number;
    }

    const commentsInput = asRecord(input.comments, "comments");
    const comments: Record<string, string> = {};
    for (const [label, comment] of Object.entries(commentsInput)) {
        if (!labels.has(label)) {
            throw new Error(`comment references unknown variant ${label}`);
        }
        comments[label] = boundedText(comment, `comment for ${label}`) as string;
    }

    let remix: Record<string, string> | undefined;
    if (input.remix !== undefined) {
        const remixInput = asRecord(input.remix, "remix");
        remix = {};
        for (const [part, source] of Object.entries(remixInput)) {
            if (!/^[a-z][a-z0-9_-]{0,31}$/i.test(part)) {
                throw new Error(`invalid remix field ${part}`);
            }
            const text = boundedText(source, `remix ${part}`) as string;
            if (text.length > 200) {
                throw new Error(`remix ${part} exceeds the text size limit`);
            }
            remix[part] = text;
        }
    }

    return {
        runId: expected.runId,
        revision: expected.revision,
        action: input.action as DesignFeedback["action"],
        preferred: preferred as string | null,
        ratings,
        comments,
        overall: boundedText(input.overall, "overall feedback", true),
        ...(remix === undefined ? {} : {remix}),
    };
}

/**
 * 生成带图片和反馈控件的设计评审页面
 * @param options 页面生成选项
 * @returns 完整 HTML 页面
 */
export function generateDesignBoardHtml(options: DesignBoardOptions): string {
    if (options.variants.length === 0) {
        throw new Error("design board requires at least one variant");
    }
    if (!Number.isInteger(options.revision) || options.revision < 1) {
        throw new Error("design board revision must be a positive integer");
    }
    const cards = options.variants.map((variant) => {
        const label = escapeHtml(variant.label);
        const bytes = readFileSync(variant.imagePath).toString("base64");
        return `<article class="variant" data-variant="${label}">
  <header><strong>Option ${label}</strong></header>
  <img src="data:${variant.mimeType};base64,${bytes}" alt="Option ${label}">
  <div class="controls">
    <label><input type="radio" name="preferred" value="${label}"> Pick ${label}</label>
    <span class="stars" data-variant="${label}">${[1, 2, 3, 4, 5].map((rating) =>
        `<button type="button" class="star" data-rating="${rating}">★</button>`
    ).join("")}</span>
    <input class="comment" data-variant="${label}" maxlength="20000" placeholder="What works or fails?">
    <button type="button" class="more" data-variant="${label}">More like this</button>
  </div>
</article>`;
    }).join("\n");
    const runId = JSON.stringify(options.runId);
    const token = JSON.stringify(options.capabilityToken);
    const revision = JSON.stringify(options.revision);

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(options.title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f7f9;color:#172033;font:14px/1.5 system-ui,sans-serif}
header.top{position:sticky;top:0;z-index:2;padding:16px 24px;background:#fff;border-bottom:1px solid #dfe3ea}
h1{font-size:18px;margin:0}.variants{max-width:1400px;margin:auto;padding:24px;display:grid;gap:24px}
.variant{background:#fff;border:1px solid #dfe3ea;border-radius:12px;padding:16px;box-shadow:0 4px 18px #1720330d}
.variant header{margin-bottom:12px}.variant img{display:block;width:100%;height:auto;border-radius:8px;border:1px solid #edf0f4}
.controls{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding-top:14px}.comment{flex:1;min-width:16rem;padding:8px}
.star{border:0;background:transparent;color:#aab1be;font-size:20px;cursor:pointer}.star.on{color:#1d5cff}
.actions{max-width:1400px;margin:0 auto 32px;padding:20px 24px;background:#fff;border:1px solid #dfe3ea;border-radius:12px}
textarea{width:100%;min-height:80px;padding:10px}.buttons{display:flex;gap:10px;margin-top:12px;flex-wrap:wrap}
button.action{padding:9px 14px;border:1px solid #aab1be;border-radius:8px;background:#fff;cursor:pointer}.primary{background:#172033!important;color:#fff}
#status{margin-top:12px;font-weight:600}.hidden{display:none}
</style>
</head>
<body>
<header class="top"><h1>${escapeHtml(options.title)}</h1></header>
<main class="variants">${cards}</main>
<section class="actions">
<label>Overall direction<textarea id="overall" maxlength="20000"></textarea></label>
<div class="buttons">
<button type="button" class="action" id="regenerate">Regenerate</button>
<button type="button" class="action" id="remix">Remix selected details</button>
<button type="button" class="action primary" id="submit">Submit feedback</button>
</div>
<div id="status"></div>
</section>
<script>
const runId = ${runId};
let revision = ${revision};
const capabilityToken = ${token};
const ratings = {};
const headers = {'Content-Type':'application/json','X-Parax-Design-Token':capabilityToken};
document.querySelectorAll('.stars').forEach(group => group.querySelectorAll('.star').forEach(button => {
  button.addEventListener('click', () => {
    ratings[group.dataset.variant] = Number(button.dataset.rating);
    group.querySelectorAll('.star').forEach(star => star.classList.toggle('on', Number(star.dataset.rating) <= ratings[group.dataset.variant]));
  });
}));
function collect(action) {
  const preferred = document.querySelector('input[name="preferred"]:checked');
  const comments = {};
  document.querySelectorAll('.comment').forEach(input => { if (input.value) comments[input.dataset.variant] = input.value; });
  return {runId, revision, action, preferred:preferred ? preferred.value : null, ratings, comments, overall:document.getElementById('overall').value || null};
}
async function send(payload) {
  const response = await fetch('./api/feedback', {method:'POST', headers, body:JSON.stringify(payload)});
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || ('HTTP ' + response.status));
  document.getElementById('status').textContent = body.action === 'submitted' ? 'Feedback submitted.' : 'Regeneration requested.';
  if (body.action !== 'submitted') poll();
}
function poll() {
  const timer = setInterval(async () => {
    const response = await fetch('./api/progress', {headers:{'X-Parax-Design-Token':capabilityToken}});
    if (!response.ok) return;
    const body = await response.json();
    if (body.status === 'serving' && body.revision > revision) { clearInterval(timer); location.reload(); }
  }, 2000);
}
document.getElementById('submit').addEventListener('click', () => send({...collect('submit'), action: 'submit'}));
document.getElementById('regenerate').addEventListener('click', () => send({...collect('regenerate'), action: 'regenerate'}));
document.getElementById('remix').addEventListener('click', () => send({...collect('remix'), action: 'remix', remix:{direction:document.getElementById('overall').value}}));
document.querySelectorAll('.more').forEach(button => button.addEventListener('click', () => send({...collect('regenerate'), action: 'regenerate', overall:'More like variant ' + button.dataset.variant})));
</script>
</body>
</html>
`;
}
