/**
 * @fileoverview 生成自包含的设计对比与反馈页面
 */
import fs from "node:fs";
import {basename} from "node:path";

// PNG 文件签名
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");

/**
 * 生成包含真实图片和反馈控件的对比板
 * @param images 本次确认的一至八张原标签图片路径
 */
export function generateDesignBoardHtml(images: readonly string[]): string {
    if (images.length < 1 || images.length > 8) {
        throw new Error("design board requires one to eight images");
    }
    const labels = images.map((image) => {
        const match = /^variant-([A-H])\.png$/.exec(basename(image));
        if (!match) {
            throw new Error(`design board image must be named variant-<A-H>.png: ${image}`);
        }
        return match[1]!;
    });
    if (new Set(labels).size !== labels.length) {
        throw new Error("design board image labels must be distinct");
    }
    const cards = images.map((image, index) => {
        const label = labels[index]!;
        if (!fs.statSync(image).isFile()) {
            throw new Error(`image path is not a file: ${image}`);
        }
        const bytes = fs.readFileSync(image);
        if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)
            || bytes.toString("latin1", 12, 16) !== "IHDR" || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)) {
            throw new Error(`design board image must be a valid PNG: ${image}`);
        }
        return `<article class="variant" data-variant="${label}">
  <h2>Option ${label}</h2>
  <img src="data:image/png;base64,${bytes.toString("base64")}" alt="Option ${label}">
  <div class="controls">
    <label><input type="radio" name="preferred" value="${label}"> Pick ${label}</label>
    <span class="stars" aria-label="Rate option ${label}">${[1, 2, 3, 4, 5].map((rating) =>
        `<button type="button" class="star" data-rating="${rating}" aria-label="${rating} stars" aria-pressed="false">★</button>`
    ).join("")}</span>
    <input class="comment" maxlength="20000" aria-label="Comment on option ${label}" placeholder="What do you like or dislike?">
    <button type="button" class="more" data-variant="${label}">More like this</button>
  </div>
</article>`;
    }).join("\n");
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Design Exploration</title>
<style>
:root{--ground:#f6f7f9;--paper:#fff;--ink:#172033;--muted:#5d697b;--line:#dfe3ea;--accent:#1d5cff;--button:#172033;--button-ink:#fff}
@media(prefers-color-scheme:dark){:root{--ground:#111722;--paper:#1b2331;--ink:#edf1f7;--muted:#afbacb;--line:#3a4658;--accent:#99b8ff;--button:#dce7ff;--button-ink:#142039}}
*{box-sizing:border-box}body{margin:0;background:var(--ground);color:var(--ink);font:14px/1.5 system-ui,sans-serif}
.top{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:16px 24px;background:var(--paper);border-bottom:1px solid var(--line)}
h1{font-size:18px;margin:0}h2{font-size:16px;margin:0 0 12px}.views{display:flex;gap:8px}
fieldset{border:0;margin:0;padding:0;min-width:0}.variants{max-width:1400px;margin:auto;padding:24px;display:grid;gap:24px}
.variants.grid{grid-template-columns:repeat(3,minmax(0,1fr))}.variant{min-width:0;background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:16px}
.variant img{display:block;max-width:100%;width:100%;height:auto}.controls{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding-top:14px}
.comment{flex:1;min-width:0;width:100%;padding:8px}.stars{display:inline-flex}.star{border:0;background:transparent;color:var(--muted);font-size:20px;padding:2px;cursor:pointer}.star.on{color:var(--accent)}
.actions{max-width:1400px;margin:0 auto;padding:0 24px 24px;display:grid;grid-template-columns:2fr 1fr;gap:24px}.actions section{display:grid;gap:12px;align-content:start}
textarea{width:100%;min-height:100px;resize:vertical;padding:10px}.buttons{display:flex;gap:8px;flex-wrap:wrap}
button,input,textarea{font:inherit;color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:4px}button{padding:8px 12px;cursor:pointer}
button.active{outline:2px solid var(--accent)}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button.primary{background:var(--button);color:var(--button-ink)}button:disabled{opacity:.55;cursor:default}#status,#feedback-copy{max-width:1400px;margin:auto;padding:16px 24px;color:var(--muted)}[hidden]{display:none!important}
#feedback-copy{white-space:pre-wrap;overflow-wrap:anywhere}
@media(max-width:760px){.actions{grid-template-columns:1fr}.variants.grid{grid-template-columns:1fr}.top{flex-wrap:wrap}}
</style>
</head>
<body>
<header class="top"><h1>Design Exploration</h1><div class="views"><button type="button" class="active" data-view="large" aria-pressed="true">Large</button><button type="button" data-view="grid" aria-pressed="false">Grid</button></div></header>
<fieldset id="feedback-controls">
<main class="variants">${cards}</main>
<div class="actions">
<section><label for="overall">Overall direction</label><textarea id="overall" maxlength="20000" placeholder="Combine elements or describe what you want to change"></textarea><button type="button" class="primary" id="submit" disabled>Take my feedback and continue →</button></section>
<section><h2>Explore more</h2><div class="buttons"><button type="button" data-action="different">Totally different</button><button type="button" data-action="match">Match my design</button></div><input id="custom" maxlength="20000" aria-label="Custom regeneration request" placeholder="Tell us what you want different"><button type="button" id="regenerate">Regenerate →</button></section>
</div>
</fieldset>
<p id="status" role="status" aria-live="polite">Select a preferred option to continue, or request new designs.</p>
<pre id="feedback-copy" hidden></pre>
<script>
const ratings = ${JSON.stringify(Object.fromEntries(labels.map((label) => [label, 0])))};
const controls = document.getElementById('feedback-controls');
const status = document.getElementById('status');
const feedbackCopy = document.getElementById('feedback-copy');
const submit = document.getElementById('submit');
document.querySelectorAll('input[name="preferred"]').forEach(radio => {
    radio.addEventListener('change', () => {
        submit.disabled = !document.querySelector('input[name="preferred"]:checked');
    });
});
let selectedAction = 'custom';
document.querySelectorAll('[data-view]').forEach(button => {
    button.addEventListener('click', () => {
        document.querySelector('.variants').classList.toggle('grid', button.dataset.view === 'grid');
        document.querySelectorAll('[data-view]').forEach(item => {
            item.classList.toggle('active', item === button);
            item.setAttribute('aria-pressed', String(item === button));
        });
    });
});
document.querySelectorAll('.variant').forEach(card => {
    card.querySelectorAll('.star').forEach(button => {
        button.addEventListener('click', () => {
            ratings[card.dataset.variant] = Number(button.dataset.rating);
            card.querySelectorAll('.star').forEach(star => {
                const selected = Number(star.dataset.rating) <= ratings[card.dataset.variant];
                star.classList.toggle('on', selected);
                star.setAttribute('aria-pressed', String(selected));
            });
        });
    });
});
document.querySelectorAll('[data-action]').forEach(button => {
    button.addEventListener('click', () => {
        selectedAction = button.dataset.action;
        document.querySelectorAll('[data-action]').forEach(item => {
            item.classList.toggle('active', item === button);
        });
    });
});
function collectFeedback() {
    const selected = document.querySelector('input[name="preferred"]:checked');
    const comments = {};
    document.querySelectorAll('.variant').forEach(card => {
        const text = card.querySelector('.comment').value;
        if (text.trim()) {
            comments[card.dataset.variant] = text;
        }
    });
    const overall = document.getElementById('overall').value;
    return {preferred:selected ? selected.value : null, ratings, comments, overall:overall.trim() ? overall : null};
}
function poll() {
    let ticks = 0;
    const timer = setInterval(async () => {
        ticks++;
        if (ticks >= 150) {
            clearInterval(timer);
            status.textContent = 'Timed out waiting for new designs. Return to your coding agent.';
            return;
        }
        try {
            const response = await fetch('./api/progress');
            if (!response.ok) {
                throw new Error('Board unavailable: HTTP ' + response.status);
            }
            const body = await response.json();
            if (body.status === 'serving') {
                clearInterval(timer);
                location.reload();
            }
        } catch (error) {
            clearInterval(timer);
            status.textContent = 'Connection lost: ' + error.message + '. Return to your coding agent.';
        }
    }, 2000);
}
async function send(regenerateAction) {
    const input = collectFeedback();
    const regenerated = regenerateAction !== undefined;
    if (!regenerated && input.preferred === null) {
        status.textContent = 'Select a displayed option before submitting.';
        return;
    }
    const payload = JSON.stringify({...input, regenerated, ...(regenerated ? {regenerateAction} : {})}, null, 2);
    try {
        const response = await fetch('./api/feedback', {
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body:payload,
        });
        const body = await response.json();
        if (!response.ok || body.received !== true) {
            throw new Error(body.error || ('HTTP ' + response.status));
        }
        controls.disabled = true;
        feedbackCopy.hidden = true;
        status.textContent = regenerated ? 'Generating new designs. Continue in your coding agent.' : 'Feedback submitted. Return to your coding agent.';
        if (regenerated) {
            controls.hidden = true;
            poll();
        }
    } catch (error) {
        controls.disabled = false;
        status.textContent = 'Feedback was not acknowledged: ' + error.message + '. Copy your feedback below and paste it in your coding agent.';
        feedbackCopy.textContent = payload;
        feedbackCopy.hidden = false;
    }
}
submit.addEventListener('click', () => send());
document.getElementById('regenerate').addEventListener('click', () => {
    const custom = document.getElementById('custom').value;
    send(custom.trim() ? custom : selectedAction);
});
document.querySelectorAll('.more').forEach(button => {
    button.addEventListener('click', () => send('more_like_' + button.dataset.variant));
});
</script>
</body>
</html>
`;
}
