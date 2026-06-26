/**
 * @fileoverview 打印诊断问题池子(markdown),stdout 输出。
 * 用法: bun plan-questions.ts
 */
const DIAGNOSTIC_QUESTIONS = `## Diagnostic Questions

A pool of angles — ask the ones that matter for THIS work, drop the rest. One question at a
time, in a sensible order; never recite as a checklist. Each angle's bracket tag is its
trigger: if it doesn't apply to this work, skip it.

Q — Should this be done at all? What is the concrete pain? [always]
  🟢 Pass: points to a concrete source — issue / user feedback / log line / data / a real code smell; can name the cost of NOT doing it (for a bug, quantify the harm happening now: scope / frequency / severity)
  🔴 Red flag: "feels like we should" / "the code is messy" / "someone mentioned it" / "happens occasionally, probably fine"

Q — What exactly, and what is explicitly OUT? [always]
  🟢 Pass: concrete behaviour/scope PLUS an explicit non-goal (what this round will NOT touch)
  🔴 Red flag: "build an X system" (vague) / states scope but draws no boundary

Q — Is the bug real, and can you reproduce it? [fixing a bug — web search for known issues]
  🟢 Pass: has repro steps / logs / a stack trace; checked whether it is a known or already-fixed issue
  🔴 Red flag: "a user said it's broken" with no reproduction

Q — Where is the root cause? [fixing a bug]
  🟢 Pass: located to file:line with the trigger chain (ask "why" until the root, not the symptom)
  🔴 Red flag: "let me just add a null check and see"

Q — Has anyone solved this already? [opening a new capability — web search]
  🟢 Pass: searched; lists existing libraries / patterns / prior art, each with a source
  🔴 Red flag: jumps to "I'll write my own" without looking

Q — Adopt an existing solution, or build your own? [when a real alternative exists]
  🟢 Pass: picks one explicitly, with a reason
  🔴 Red flag: defaults to building without comparing

Q — If building your own, why is it better? [choosing to build — web verify]
  🟢 Pass: names the specific shortcoming of the mature option AND how yours fixes it
  🔴 Red flag: "simpler" / "fits us better" with no evidence

Q — Is there test coverage protecting what you will touch? [changing existing code]
  🟢 Pass: tests cover this area, runnable and green — a real safety net exists
  🔴 Red flag: wants to change battle-tested code with no tests (solid tests are the precondition for safe change)

Q — Target structure + steps, and how do you keep it behaviour-preserving? [restructuring]
  🟢 Pass: a clear target shape AND an incremental step plan AND leans on tests, adding no new functionality mid-way
  🔴 Red flag: "I'll restructure as I go" / sneaks in logic changes along the way

Q — Blast radius + red lines. [always]
  🟢 Pass: lists callers/modules affected (codegraph) AND names what must NOT change
  🔴 Red flag: "just this one spot, nothing else" / "internal only"`;

process.stdout.write(`${DIAGNOSTIC_QUESTIONS}\n`);
