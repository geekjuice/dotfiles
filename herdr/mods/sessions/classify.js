// What a stopped session is waiting on, read off its screen. Text in,
// { group, ask } out: `ask` is the line to show under the session's name, and
// a null group means nothing on screen said, so the caller falls back to the
// agent's own status.

// Tried in order against the ask. A "Waiting on you" line that matches none is "turn".
export const RULES = [
  { group: "results", ask: /\b(sql|quer(?:y|ies)|results?|output|csv|dry[- ]run)\b/i },
  // An offer the session acts on once you say the word: say "go", say "merge", say "x" and I'll….
  // Not an aside: or say "x", say "x" if you want.
  { group: "go", ask: /(?<!\bor\s)\bsay\s+["'“‘`](?:go|yes|ok|merge|ship|proceed|implement|build|start)\b|(?<!\bor\s)\bsay\s+["'“‘`][^"'”’`]{1,40}["'”’`],?\s+(?:and I['’]ll|to (?:start|begin|proceed|merge|ship|implement))\b|\bgo[- ]ahead\b|\bapprov/i },
  { group: "input", ask: /\?\s*$/ },
];

// A blocked session showing Claude Code's plan approval, not a permission prompt or a question.
const PLAN = /Would you like to proceed\?|Ready to code\?|keep planning/i;

const RULE_LINE = /^\s*[─━═]{10,}/;
const PROMPT = /^[❯>]\s+\S/;
const BALL = /^\s*(?:⏺\s*)?(Waiting on you\s*:|Next\s*:|(?:(?:The )?ball(?:['’]s| is) with you|Your move)\s*[:.])\s*(.*)$/i;
const VERDICT = /^\s*(?:⏺\s*)?(DONE_WITH_CONCERNS|DONE|BLOCKED|NEEDS_CONTEXT)\b/;
const RECAP = /^\s*※ recap:\s*(.*)$/;
const ME = /^(you|nick)\b/i;

function lastIndex(lines, test) {
  for (let i = lines.length - 1; i >= 0; i--) if (test(lines[i])) return i;
  return -1;
}

// A wrapped paragraph: the line at `i` (from `first`) and the indented lines under it.
function paragraph(lines, i, first) {
  const out = [first.trim()];
  for (let j = i + 1; j < lines.length && out.length < 6; j++) {
    const line = lines[j];
    if (!/^\s+\S/.test(line) || BALL.test(line) || VERDICT.test(line)) break;
    out.push(line.trim());
  }
  return out.join(" ").trim();
}

// Claude replied: a message line, or the "Cooked for 3s" line that closes a turn.
const REPLY = /^\s*⏺|^[^\sA-Za-z0-9] \S+ for \d/;

// The last turn on screen: what is above the input box and below the last message Claude
// replied to. A local command (/rename, /compact) gets no reply, so it starts no turn.
function lastTurn(text) {
  const lines = text.split("\n").filter((l) => !l.startsWith("[hc]"));
  const rules = lines.map((l, i) => (RULE_LINE.test(l) ? i : -1)).filter((i) => i >= 0);
  const above = lines.slice(0, rules.length >= 2 ? rules.at(-2) : (rules[0] ?? lines.length));
  let end = above.length;
  for (let i = above.length - 1; i >= 0; i--) {
    if (!PROMPT.test(above[i])) continue;
    if (above.slice(i + 1, end).some((l) => REPLY.test(l))) return above.slice(i + 1);
    end = i;
  }
  return above;
}

export function classify(status, text) {
  if (status === "blocked") {
    const tail = text.split("\n").slice(-40);
    const question = tail[lastIndex(tail, (l) => /\?\s*$/.test(l))]?.trim() ?? "";
    return { group: PLAN.test(text) ? "go" : "input", ask: question };
  }
  const turn = lastTurn(text);
  const ballAt = lastIndex(turn, (l) => BALL.test(l));
  const recapAt = lastIndex(turn, (l) => RECAP.test(l));
  const verdictAt = lastIndex(turn, (l) => VERDICT.test(l));
  if (ballAt >= 0) {
    const [, kind, rest] = BALL.exec(turn[ballAt]);
    const whole = paragraph(turn, ballAt, rest);
    if (/^next/i.test(kind) && !ME.test(whole)) return { group: "others", ask: whole };
    const ask = whole.replace(/^(?:you|nick)\s*[—–.,:-]\s*/i, "");
    return { group: RULES.find((rule) => rule.ask.test(ask))?.group ?? "turn", ask };
  }
  if (verdictAt >= 0 && /^(BLOCKED|NEEDS_CONTEXT)$/.test(VERDICT.exec(turn[verdictAt])[1])) {
    return { group: "input", ask: paragraph(turn, verdictAt, turn[verdictAt].replace(/^\s*⏺\s*/, "")) };
  }
  const recap = recapAt >= 0 ? paragraph(turn, recapAt, RECAP.exec(turn[recapAt])[1]) : "";
  return { group: RULES.find((rule) => recap && rule.group !== "input" && rule.ask.test(recap))?.group ?? null, ask: recap };
}
