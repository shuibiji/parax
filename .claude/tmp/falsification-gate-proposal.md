# SF plan — Falsification Gate: proposal for adversarial review

## What this is
A redesign of SF plan's requirement intake. Before ANY questions are asked, plan
MUST first try to FALSIFY the requirement — assume it is WRONG, and try to prove it.

Only if falsification fails (with evidence) does the requirement survive and proceed
to diagnostic questions.

## Evidence from 6 real projects

All 6 implement a "challenge-first gate BEFORE downstream work":

**1. The Fool skill (jeffallan/claude-skills)** — 5 falsification modes.
   "Test the Evidence" mode: extract claims → apply falsification criteria →
   grade evidence → find competing explanations. Steelman before attacking.
   Source: https://github.com/jeffallan/claude-skills/blob/main/skills/the-fool/SKILL.md

**2. Devil's Advocate (carrilloapps/skills, v2.8.8)** — Primary execution gate.
   Runs FIRST, before ANY tool/agent/skill. ALL actions blocked until user explicitly
   approves. Execution Hierarchy: 1. Devil's Advocate → 2. Resources → 3. Verification.
   Source: https://github.com/carrilloapps/skills/blob/main/devils-advocate/SKILL.md

**3. resolve-advocate (Forge, Issue #160)** — Stage 3 between planner and implementor.
   Returns PROCEED / REVISE / ESCALATE verdict. "If the planner produces a bad plan,
   the implementor executes it before the reviewer catches problems. By then, code
   has been written, committed, and pushed — wasting compute and API budget."
   REVISE re-runs planner with feedback (max 1 cycle). ESCALATE → needs-human.
   Source: https://github.com/allan-mobley-jr/forge/issues/160

**4. Premortem skill (parcadei/Continuous-Claude-v3)** — "Imagine this failed 3 months
   from now. Why?" Tiger/Paper Tiger/Elephant classification. REQUIRED verification
   checklist before flagging ANY risk: context_read, fallback_check, scope_check,
   dev_only_check. "If ANY verification check is 'no' or 'unknown', DO NOT flag."
   Source: https://github.com/parcadei/Continuous-Claude-v3/blob/main/.claude/skills/premortem/SKILL.md

**5. Validation Frameworks (slgoodrich/agents)** — Risk × Impact matrix.
   "For each assumption, design the cheapest test that could prove it wrong."
   5 validation types: Problem, Solution, Market, Usability, Technical.
   Source: https://lobehub.com/skills/slgoodrich-agents-validation-frameworks

**6. "Prove it wrong" (Future Foundry)** — "The best innovation teams don't start a
   test by proving they're right. They start by trying to prove they're wrong."
   Pre-commit to success/failure criteria BEFORE testing to avoid confirmation bias.
   "If your hypothesis can't be wrong, you can't learn anything."
   Source: https://www.future-foundry.io/blog/how-to-design-experiments-that-actually-work

## The cross-cutting pattern

| Attribute | All 6 agree |
|-----------|------------|
| Timing | BEFORE implementation, BEFORE questions — FIRST |
| Posture | Assume wrong; try to prove it |
| Independence | Advocate ≠ planner; cannot be self-review |
| Evidence bar | Must cite specific source; "no evidence found" = not positive evidence |
| Pre-commit | Define falsification criteria BEFORE running checks |
| Verdict | Structured: PROCEED / REVISE / KILL, not "looks good" |
| Downstream effect | Gates what follows; REVISE loops back; KILL stops |

## Proposal: SF plan Falsification Gate

### Phase 0 — FALSIFY (runs FIRST, before ANY question)

**Posture:** "This requirement is wrong until proven otherwise."

**Three falsification axes** (each corresponds to a DIFFERENT kind of "wrong"):

| Axis | The challenge | If proven → |
|------|-------------|------------|
| **A: Direction wrong** | Problem is real but this approach won't solve it. Evidence: code/runtime measurement shows bottleneck elsewhere, precedent shows simpler path, etc. | REFRAME — keep the goal, change the approach. Rewrite the requirement. |
| **B: No real ground** | This doesn't come from actual behavior or observed pain. No past incident, no repro, no user report, no measurable cost. | KILL — no real scenario. Stop with evidence. |
| **C: Premature** | Thing is right, direction is right, but timing is wrong. Dependency not ready, upstream will change, higher-priority fire blocks it. | DEFER — write to a backlog/bounty file, with the condition that would unblock it. |

**Evidence discipline (from Premortem skill + Validation Frameworks):**

Every axis check MUST produce:
```
| Claim (what must be true for requirement to be right) |
| Evidence type: repo | runtime | user | precedent |
| Source: concrete command output / file:line / git log / measurement |
| Observed: what the source actually shows |
| Verdict: FALSIFIED | SURVIVED (with positive evidence) | UNVERIFIABLE (→ becomes premise question) |
```

Rules:
- "No evidence found" is NOT positive evidence. Falsification can use absence; survival CANNOT.
- "UNVERIFIABLE" claims → become the EXISTING Step 2 premise questions the user must answer. plan does NOT invent answers.
- At least ONE falsifier must be ATTEMPTED and FAILED for a claim to SURVIVE.
- At least ONE positive source must SUPPORT the claim for it to SURVIVE.

**Falsifier construction (from Future Foundry):**
For each load-bearing assumption, construct the CHEAPEST test that would prove it wrong:
- "This requirement assumes X. If X is false, the requirement is wrong. Can I verify X from code/git/logs without asking the user?"
- Run that test. Report the result.

### Phase 0 verdict → what happens next

| Verdict | Condition | Next |
|---------|----------|------|
| SURVIVES | All 3 axes: at least 1 falsifier failed + at least 1 positive source supports. UNVERIFIABLE claims tagged. | → Phase 1 (diagnostic questions, existing Step 2-4 flow) |
| REFRAME (axis A) | Direction falsified but root goal real. | → Rewrite the requirement to reflect the goal, not the bad approach. Re-run Phase 0 on the reframed requirement. |
| KILL (axis B) | No real ground. | → STOP. Report with evidence. Delete any draft plan. |
| DEFER (axis C) | Premature. | → Write to a deferral file. Report the unblocking condition. STOP. |

### Phase 1 — Diagnostic questions (only if SURVIVES)
The current ~11 questions (Step 2, lines 305-347) are reduced to the WHAT-only 5 from prior consensus. Those run ONLY after Phase 0 clears.

### Proportionality (from Forge's max-1-revise-cycle)
- **Micro-falsification**: one evidence check, skip full ceremony. When ALL: localized, reversible, < 2 min to check, low failure cost.
- **Full Phase 0**: otherwise.
- Compression is NEVER allowed at a trust boundary (security/data/shared state).

---

## ATTACK THIS
You are an adversarial reviewer. Find where this breaks. Be concrete. Use worked examples.
1. Is "assume wrong until proven right" too heavy for a solo dev opening 3 small requirements a day? Will it train the user to skip it?
2. Are the 3 axes (direction / ground / timing) MECE? What kind of "wrong" slips through?
3. Does the evidence discipline actually bite, or can the LLM confabulate "sources" that look convincing?
4. Forge limits REVISE to 1 cycle. Should SF limit reframe loops?
5. Single strongest reason this gate becomes ceremony despite the evidence bar.

End with:
VERDICT: adopt | adopt-with-changes | reject
SINGLE MOST IMPORTANT CHANGE: <one sentence>
