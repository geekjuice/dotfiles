// Every session in one list, nested under its space. It stands in for the
// spaces list and the tab bar. A space has two sections: Active, where every
// session starts, and Inactive, for ones set aside but not closed. The person
// moves a session between them with the button its row shows under the
// pointer, in place of its age. Each section lists the latest to change first.
// When a session stops, its screen is read once (`hc read`) and classify.js
// says from its closing "Waiting on you: …" / "Next: …" line whether it needs
// the person: that feeds the row's tooltip and the toast.
// A session is unread while it holds something the person has not looked
// at: its row's name is lit and it counts in the "unread" numbers, until
// they open it. cmd-j (sessions.next) goes to the unread session that has
// waited longest. cmd-shift-u (sessions.unread) marks the shown session unread,
// or read again, and a session's menu does the same for its own.
// Click goes there, double-click renames its tab, right-click opens the tab
// menu. cmd-alt-t (sessions.todo) opens the todo box (mods/todo) about the
// shown session, and the tab menu has it as "Add todo". A space's row folds on click and opens the space menu on right-click.
// A space stays listed once its last session closes: Herdr closes the space then, and the
// sidebar keeps its name and folder (keep()). A click on the empty one offers what to start
// there, with no folder dialog, and only its menu's Remove takes it off the list.
// Reviews, below the spaces, is one flat list of the sessions the person put
// there: started from its +, dragged onto it, or moved from their menu. None
// goes there by itself. They are quick and short-lived, so they stay out of
// their space's rows, the "unread" counts and the cmd-j walk. One goes by its
// pull request and who wrote it ("#12 (Ada)") unless its tab was named by hand.
// Closed, last, lists the Claude Code sessions that went (their tab was closed, or the
// program ended), the latest first. A click peeks at one (mods/closed-peek) and leaves it
// there. Its menu, and the peek box, resume it in a new tab where it was, or remove it.
// cmd-shift-t (sessions.reopen) resumes the last one. It shows only with something in it, and
// starts folded. Its trash button removes them all.
// A session that /nick:go opened on an issue goes by a short name for the issue and its number
// ("Investigate API Errors (#12)") unless its tab was named by hand.

import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, panes, spaces, terminals, machines, hc, run, exec, theme, layout, window, checking, setAgentOrder, shared, setShared, openOverlay, nextCommand, pickFolder, home } from "herdr";
import { classify } from "./classify.js";

// The groups classify.js can name that mean the session is waiting on the person.
const NEEDS_YOU = new Set(["input", "go", "results", "turn"]);
// How far a press may travel, px, before the row shows as being dragged.
const SLOP = 4;
const BRIEF = "/Users/nickhwang/.config/herdr-app/mods/brief/brief.py";

// Same title rules as the shipped tab bar: a tab nobody named follows its agent's live title.
// That title is shown in Title Case, unless the person wrote it themselves (`own`).
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
function label(tab, lead, own) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? (own ? live : titleCase(live)) : base;
}

// Herdr's own rename box starts empty for a name nobody typed: a space called after its folder,
// a tab showing its session's title. This one starts from the name shown.
const nameBox = (what, value, id, hint) => ({ mod: "prompt", kind: "dialog", width: 420, height: 212,
  props: { title: `rename ${what}`, value, hint, command: { name: `${what}.rename`, args: { id } } } });
const spaceBox = (space) => nameBox("space", space.name, space.id, "empty: named after its folder");
const tabBox = (s) => nameBox("tab", s.title, s.tab.id, "empty: follows its session's title");

// The popup that takes a todo's text (mods/todo), about this session.
const todoBox = (s) => ({ mod: "todo", kind: "popup", width: 460, height: 150,
  props: { part: "box", link: s?.terminal ? { terminal: s.terminal, session: s.title, space: s.space?.name ?? null } : null } });
// The pull request a review was pointed at ("12", "--light #12", ".../pull/12"), or null.
const pullOf = (review) => /(?:\/pull\/|(?:^|\s)#?)(\d+)\b/.exec(review ?? "")?.[1] ?? null;
// What gh looks that pull request up by: its address when the words have one, else its number.
const askOf = (words) => /https?:\/\/\S+\/pull\/\d+/.exec(words ?? "")?.[0] ?? pullOf(words);
// The issue a /nick:go was pointed at: its address or "#12" as the first word after the flags,
// or a bare number as the only one. Null for a problem put in words ("3 tests fail").
const issueOf = (words) => {
  const [first = "", ...rest] = (words ?? "").replace(/--(?:review-)?score[= ]\s*\d+/g, " ").split(/\s+/).filter((word) => word && !word.startsWith("--"));
  return /^https?:\/\/\S+\/(?:issues|pull)\/\d+/.exec(first)?.[0] ?? /^#(\d+)$/.exec(first)?.[1] ?? (rest.length ? null : /^\d+$/.exec(first)?.[0] ?? null);
};
// Title Case: small words stay small between the first word and the last. A word written with
// capitals inside ("API", "GraphQL") or one that reads as code (main.js, foo_bar, src/x) stays as written.
const SMALL = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "if", "in", "into", "of", "on", "or", "the", "to", "via", "vs", "when", "with"]);
const titleCase = (text) => {
  const words = text.split(/\s+/).filter(Boolean);
  return words.map((word, i) => (i > 0 && i < words.length - 1 && SMALL.has(word.toLowerCase()) ? word.toLowerCase()
    : /[._/\\]\w/.test(word) ? word
    : word.split("-").map((part) => (/^.+[A-Z]/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1))).join("-"))).join(" ");
};
// An issue's title as a session's name, until Haiku has a shorter one: without its leading
// "[tags]", in Title Case, as many whole words as fit beside the number, and no small word left
// hanging at the end.
function cut(title, room = 30) {
  const words = titleCase(title.replace(/^(?:\s*\[[^\]]*\])+/, "").replace(/[.?!:]+$/, "")).split(" ");
  const kept = [words[0].slice(0, room)];
  for (const word of words.slice(1)) {
    if (kept.join(" ").length + 1 + word.length > room) break;
    kept.push(word);
  }
  while (kept.length > 1 && SMALL.has(kept.at(-1))) kept.pop();
  return kept.join(" ");
}
// What the + on Reviews starts, and the command it is sent ahead of the pull request.
const REVIEWER = ["claude"];
const REVIEW = "/nick:review";

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.foreground) : image(program.icon).size(size).flex_none();
}

function mark(t, status) {
  if (status === "blocked") return h_flex().h(18).px(4).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child("!");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded_full();
  if (status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === "done" ? slot.child(dot.bg(t.done)) : slot;
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

// The red count on a heading: how many of its sessions are unread.
const badge = (t, count) => h_flex().h(18).px(6).flex_none().items_center().rounded(9).bg(t.blocked + "26")
  .text_size(11).font_semibold().text_color(t.blocked).tooltip(`${count} unread`).child(String(count));

// Changes when the session stops again. Looking at a finished one (done -> idle) leaves it alone.
const stopKey = (a) => `${a.status === "done" ? "idle" : a.status}:${a.since ?? a.seq}`;
// What `seen` holds for a session the person marked unread: no stop a session can be on.
const UNREAD = "unread";

export default class Sessions extends View {
  init(_props, cx) {
    this.info = {}; // agent address -> { key, group, ask }
    this.reading = 0; // when the read in flight started; 0: none
    try { this.folded = new Set(JSON.parse(localStorage.getItem("sessions.folded") ?? "[]")); }
    catch { this.folded = new Set(); }
    this.drag = null; // { kind: "pin" | "space", id, x, y }: the row that was pressed, and where
    this.drop = null; // { id, after }: the row a drop would land beside
    this.moving = false; // the press has travelled far enough to show as a drag
    this.briefAsked = null; // the last show/hide asked of the right panel that has not happened yet
    this.spoke = {}; // terminal address -> { key, asked, said }: see spoken()
    // Pinned tabs, by tab id, in the order they were pinned: they list first, whatever their space.
    try { this.pinned = JSON.parse(localStorage.getItem("sessions.pinned") ?? "[]"); }
    catch { this.pinned = []; }
    // Tabs set aside, by tab id: they list under Inactive in their space, out of the "unread" counts.
    try { this.inactive = JSON.parse(localStorage.getItem("sessions.inactive") ?? "[]"); }
    catch { this.inactive = []; }
    // The tabs in Reviews, by tab id: started from its +, dragged there, or moved from their menu.
    try { this.reviews = JSON.parse(localStorage.getItem("sessions.reviews") ?? "{}"); }
    catch { this.reviews = {}; }
    // What each session was opened with: agent address -> { key, asked, opened, review, go }.
    try { this.opened = JSON.parse(localStorage.getItem("sessions.opened") ?? "{}"); }
    catch { this.opened = {}; }
    // The pull request each review is on, by tab id: { ask, author }. `ask` is what gh looks it up
    // by; `author` is the first name of who wrote it, null when GitHub has no such pull request.
    this.pullsText = localStorage.getItem("sessions.pulls") ?? "{}";
    try { this.pulls = JSON.parse(this.pullsText); }
    catch { this.pulls = {}; }
    this.tried = {}; // tab id -> when GitHub was last asked who wrote its pull request
    // The issue each /nick:go session is on: agent address -> { ask, tried, number, title, name }.
    // `ask` is what gh looks it up by, `name` Haiku's short name for it. No `number`: not found yet.
    try { this.issues = JSON.parse(localStorage.getItem("sessions.issues") ?? "{}"); }
    catch { this.issues = {}; }
    this.wiping = false; // Closed's trash button was pressed once and waits for the second press
    this.began = 0; // the `at` of the last review the + started
    this.expect = null; // { ask, before, at }: a review was started, and its tab has not shown yet
    this.asking = 0; // when the ask in flight started; 0: none
    this.menuTab = null; // the tab whose menu was opened last
    this.menuMark = null; // { id, unread }: the session that menu marks and how, null when it offers neither
    this.menuGone = null; // the closed session whose menu or peek box was opened last
    this.clearing = false; // Clear was pressed once and waits for the second press
    this.over = null; // the row under the pointer
    this.names = ""; // what was last published as "sessions.names"
    this.queue = ""; // and as "sessions.waiting"
    // What the person has looked at: agent address -> the stop (stopKey) they opened it on.
    try { this.seen = JSON.parse(localStorage.getItem("sessions.seen") ?? "{}"); }
    catch { this.seen = {}; }
    this.met = new Set(); // agents this copy has listed before
    this.shownTab = undefined; // the tab of the session shown at the last draw, null for none: see look()
    // Every space seen, open or not, in the order listed: { key, id, name, named, folder, machine }.
    // `key` is the id it was first seen with, `id` the one it has now or had last. See keep().
    this.keptText = localStorage.getItem("sessions.kept") ?? "[]";
    try { this.kept = JSON.parse(this.keptText); }
    catch { this.kept = []; }
    this.sections = []; // the space sections as last drawn: a space's id, or "kept-<key>"
    // How each Claude Code session comes back once its tab is gone: agent address ->
    // { key, asked, told, id, cwd, argv, named }, from brief.py --resume. `told`: the ask was answered.
    // No `id`: nothing to bring back.
    this.back = {};
    this.backing = 0; // when the ask in flight started; 0: none
    this.rows = {}; // agent address -> what its row showed at the last draw: see shut()
    // The sessions that closed, the latest first: { id, cwd, argv, title, space, name, review, pull, at }.
    // `space` is its space's key among the kept ones: a space opened again has a new id.
    try { this.closed = JSON.parse(localStorage.getItem("sessions.closed") ?? "[]"); }
    catch { this.closed = []; }
    this.beat = 0; // when the key loop last ran
    this.turn = 0; // which key loop is the current one
    this.pending = null; // the one outstanding nextCommand(), handed to a restarted loop
    if (!checking()) cx.timer.every(30000, (cx) => { if (window()?.visible) cx.notify(); });
  }

  read(stale, cx) {
    this.reading = Date.now();
    cx.spawn(async (cx) => {
      // The status flips as the turn ends; give the last lines a moment to land.
      await cx.sleep(400);
      for (const { address, key, status } of stale) {
        let text = "";
        try {
          const r = await hc(["read", address, "--lines", "30"]);
          if (r.code === 0) text = r.stdout ?? "";
        } catch {}
        this.info[address] = { key, ...classify(status, text) };
      }
      this.reading = 0;
      cx.notify();
    });
  }

  // Asks brief.py, in one go, what the sessions not yet typed into were opened with. One is asked
  // about again when its state changes, and now and then while it works, until it has been typed into.
  // One noted before `go` was asked for is asked about once more.
  openers(live, cx) {
    const now = Date.now();
    const due = live.filter((a) => {
      const known = this.opened[a.address];
      return !known || known.go === undefined || (!known.opened && (known.key !== stopKey(a) || (a.status === "working" && now - known.asked > 20000)));
    });
    // An ask that never came back (its task went with a layout change) is given up on after 40s.
    if (!due.length || now - this.asking < 40000) return;
    this.asking = now;
    for (const a of due) this.opened[a.address] = { key: stopKey(a), asked: now, opened: false, review: null, go: null };
    cx.spawn(async (cx) => {
      try {
        const told = JSON.parse((await exec("python3", [BRIEF, "--opened", ...due.map((a) => a.address)], { timeout: 30000 })).stdout);
        for (const a of due) if (this.opened[a.address] && told[a.address]) Object.assign(this.opened[a.address], told[a.address]);
        localStorage.setItem("sessions.opened", JSON.stringify(this.opened));
      } catch {}
      this.asking = 0;
      cx.notify();
    });
  }

  // Asks brief.py, in one go, how each Claude Code session would be brought back. One is asked
  // about again when its state changes (/clear gives it a new id), when an ask went unanswered,
  // and now and then while a new one works, until there is something to bring back.
  comebacks(live, cx) {
    const now = Date.now();
    const due = live.filter((a) => {
      const known = this.back[a.address];
      return !known || known.key !== stopKey(a) || (!known.told && now - known.asked > 40000)
        || (!known.id && a.status === "working" && now - known.asked > 20000);
    });
    // An ask that never came back (its task went with a layout change) is given up on after 40s.
    if (!due.length || now - this.backing < 40000) return;
    this.backing = now;
    for (const a of due) this.back[a.address] = { ...this.back[a.address], key: stopKey(a), asked: now, told: false };
    cx.spawn(async (cx) => {
      try {
        const told = JSON.parse((await exec("python3", [BRIEF, "--resume", ...due.map((a) => a.address)], { timeout: 30000 })).stdout);
        // An answer with nothing in it leaves the id the session had: a process on its way out
        // has already lost its record.
        for (const a of due) {
          if (!this.back[a.address]) continue;
          const was = this.back[a.address].id;
          Object.assign(this.back[a.address], { told: true }, told[a.address]);
          // /clear started the session over under a new id: what it is opened with next is read again.
          if (was && this.back[a.address].id !== was) {
            delete this.opened[a.address];
            delete this.issues[a.address];
          }
        }
      } catch {}
      this.backing = 0;
      cx.notify();
    });
  }

  // Notes the sessions that closed: listed at the last draw, and not now. One is kept only with
  // a way back, and one that runs again, however it came back, is no longer closed.
  shut(list) {
    const key = (space) => this.kept.find((e) => e.id === space)?.key ?? space ?? null;
    const rows = Object.fromEntries(list.filter((s) => s.agent).map((s) => [s.id, { title: s.title, space: key(s.space?.id),
      name: s.tab?.named ? s.tab.name : null, review: this.review(s), pull: this.pulls[s.tab?.id] ?? null }]));
    // "Send back" takes a terminal's pane away and leaves its program running. Such a session
    // has not closed: it is looked at again on the next draw.
    const alive = new Set(terminals().filter((x) => x.state === "live" && x.program?.key === "claude").map((x) => x.address));
    const missing = Object.keys(this.rows).filter((address) => !(address in rows));
    for (const address of missing.filter((address) => alive.has(address))) rows[address] = this.rows[address];
    const went = missing.filter((address) => !alive.has(address) && this.back[address]?.id)
      .map((address) => ({ id: this.back[address].id, cwd: this.back[address].cwd, argv: this.back[address].argv, ...this.rows[address], at: Date.now() }));
    for (const address of Object.keys(this.back)) if (!(address in rows)) delete this.back[address];
    this.rows = rows;
    const running = new Set(Object.values(this.back).map((way) => way.id));
    const closed = [...went, ...this.closed.filter((entry) => !went.some((other) => other.id === entry.id))]
      .filter((entry) => !running.has(entry.id)).slice(0, 20);
    if (closed.length === this.closed.length && closed.every((entry, i) => entry === this.closed[i])) return;
    this.closed = closed;
    this.wiping = false;
    localStorage.setItem("sessions.closed", JSON.stringify(closed));
  }

  // Takes a closed session off the list.
  forget(id) {
    this.wiping = false; // the trash button's question was about the list as it was
    this.closed = this.closed.filter((entry) => entry.id !== id);
    localStorage.setItem("sessions.closed", JSON.stringify(this.closed));
  }

  // Brings a closed session back, resumed, as a tab in the space it was in. A space that has
  // closed since is opened again, as its kept row would. A review comes back as one.
  reopen(entry) {
    if (!this.closed.includes(entry)) return;
    this.forget(entry.id);
    const here = spaces();
    if (entry.review) this.expect = { ask: entry.pull?.ask ?? null, before: new Set(here.flatMap((s) => s.tabs.map((tab) => tab.id))), at: Date.now() };
    const start = { folder: entry.cwd, argv: entry.argv };
    const kept = this.kept.find((e) => e.key === entry.space);
    const space = here.find((s) => s.id === (kept?.id ?? entry.space));
    if (space) run("tab.new", { space: space.id, ...start, ...(entry.name ? { name: entry.name } : {}) });
    else run("space.new", { ...(kept?.named ? { name: kept.name } : {}), ...start, machine: "", ...(entry.name ? { tab: entry.name } : {}) });
  }

  // A review: its tab is in Reviews. Only the person puts one there.
  review(s) {
    return Boolean(s.tab) && this.reviews[s.tab.id] === true;
  }

  // Puts a tab in Reviews, or takes it out. A pin would keep it up top, so it is unpinned.
  place(id, into) {
    if (into) this.reviews[id] = true;
    else delete this.reviews[id];
    this.pinned = this.pinned.filter((pin) => pin !== id);
    localStorage.setItem("sessions.reviews", JSON.stringify(this.reviews));
    localStorage.setItem("sessions.pinned", JSON.stringify(this.pinned));
  }

  // "Move to Reviews" / "Move out of Reviews" in a session's menu (sessions.review): the session
  // whose menu was opened last.
  shelve() {
    const s = this.sessions().find((s) => s.tab?.id === this.menuTab);
    if (s) this.place(s.tab.id, !this.review(s));
  }

  // The + on Reviews opens a box (mods/review-new) that hands back the pull request typed, as
  // shared "sessions.review-new" ({ ask, at }). Its review starts in the shown space, in the
  // folder that space's sessions start in, and the person stays where they are.
  begin(asked, cx) {
    cx.spawn(async () => { setShared("sessions.review-new", null); });
    // One left over from before a restart is not what the person wants now.
    if (asked.at === this.began || Date.now() - asked.at > 60000) return;
    this.began = asked.at;
    const here = spaces();
    const folder = this.kept.find((e) => e.id === here.find((s) => s.active)?.id)?.folder;
    this.expect = { ask: askOf(asked.ask), before: new Set(here.flatMap((s) => s.tabs.map((tab) => tab.id))), at: Date.now() };
    cx.spawn(async () => { run("tab.new", { ...(folder ? { folder } : {}), argv: REVIEWER, task: `${REVIEW} ${asked.ask}`, focus: false }); });
  }

  // The tab a started review opens in is a review from the moment it shows. `run` does not say
  // which tab it made, so it is the first one that was not there before.
  adopt(here) {
    const made = here.flatMap((s) => s.tabs).find((tab) => !this.expect.before.has(tab.id));
    if (!made && Date.now() - this.expect.at < 15000) return;
    if (made && this.expect.ask) this.pulls[made.id] = { ask: this.expect.ask };
    if (made) this.place(made.id, true);
    this.expect = null;
  }

  // Asks GitHub who wrote each review's pull request, for its title. One it could not be reached
  // for is asked about again after a minute. A tab named by hand shows its own name, so is not asked for.
  authors(reviews, cx) {
    const now = Date.now();
    for (const s of reviews) {
      const id = s.tab.id;
      const ask = this.pulls[id]?.ask;
      if (!ask || this.pulls[id].author !== undefined || s.tab.named || now - (this.tried[id] ?? 0) < 60000) continue;
      this.tried[id] = now;
      // A number means the repository of the folder the session works in.
      const cwd = panes().find((pane) => pane.tab === id && pane.cwd)?.cwd;
      cx.spawn(async (cx) => {
        let author; // stays unknown when GitHub could not be reached
        try {
          const r = await exec("gh", ["pr", "view", ask, "--json", "author"], { ...(cwd ? { cwd } : {}), on: s.space?.machine ?? null, timeout: 20000 });
          if (r.code === 0) {
            const by = JSON.parse(r.stdout).author;
            author = (by.name || by.login).trim().split(/\s+/)[0];
          } else if (/Could not resolve/.test(r.stderr ?? "")) author = null;
        } catch {}
        if (author === undefined || this.pulls[id]?.ask !== ask) return;
        this.pulls[id] = { ask, author };
        cx.notify();
      });
    }
  }

  // Names the sessions a /nick:go opened on an issue after it: GitHub is asked for the issue's
  // title, then brief.py (Haiku) for a short name. Until that comes, and if it never does, the
  // title is cut to fit. An issue GitHub could not be reached for is asked about again after a
  // minute. A session the person named, as a tab here or in Claude Code (/rename, which brief.py
  // --resume reports as `named`), shows that name, so is not asked for.
  entitle(list, cx) {
    const now = Date.now();
    for (const s of list) {
      const ask = s.agent && s.tab && !s.tab.named && !this.back[s.id]?.named ? issueOf(this.opened[s.id]?.go) : null;
      const known = this.issues[s.id];
      if (!ask || (known?.ask === ask && (known.number !== undefined || now - known.tried < 60000))) continue;
      this.issues[s.id] = { ask, tried: now };
      // A number means the repository of the folder the session works in.
      const cwd = panes().find((pane) => pane.tab === s.tab.id && pane.cwd)?.cwd;
      cx.spawn(async (cx) => {
        const keep = (more) => {
          if (this.issues[s.id]?.ask !== ask) return false;
          Object.assign(this.issues[s.id], more);
          localStorage.setItem("sessions.issues", JSON.stringify(this.issues));
          cx.notify();
          return true;
        };
        try {
          const r = await exec("gh", ["issue", "view", ask, "--json", "number,title"], { ...(cwd ? { cwd } : {}), on: s.space?.machine ?? null, timeout: 20000 });
          // An issue GitHub does not have is not asked about again.
          const found = r.code === 0 ? JSON.parse(r.stdout) : /Could not resolve/.test(r.stderr ?? "") ? { number: null, title: "" } : null;
          if (!found || !keep({ number: found.number, title: found.title ?? "" }) || !found.title) return;
          const told = await exec("python3", [BRIEF, "--name", found.title], { timeout: 70000 });
          const name = told.code === 0 ? String(JSON.parse(told.stdout).name ?? "").trim() : "";
          // Longer than that is a sentence, not a name.
          if (name && name.length <= 40) keep({ name });
        } catch {}
      });
    }
  }

  sessions() {
    const allPanes = panes();
    const tabs = new Map(spaces().flatMap((space) => space.tabs.map((tab) => [tab.id, { tab, space }])));
    const list = agents();
    // A review goes by its pull request and who wrote it, and a session /nick:go opened on an issue
    // by a short name for the issue and its number, unless the person named the tab or the session.
    const called = (tab, usual, address) => {
      if (tab.named) return usual;
      const pull = this.reviews[tab.id] === true ? this.pulls[tab.id] : null;
      if (pull) return `#${pullOf(pull.ask)}${pull.author ? ` (${pull.author})` : ""}`;
      const issue = this.back[address]?.named ? null : this.issues[address];
      const short = issue?.title ? cut(issue.name ?? issue.title) : "";
      return short ? `${short} (#${issue.number})` : usual;
    };
    const out = list.map((a) => {
      const at = tabs.get(a.tab);
      const known = this.info[a.address]?.key === stopKey(a) ? this.info[a.address] : null;
      // Until its screen is read, a stopped session stays where it was: under Working.
      const group = a.status === "working" ? "working"
        : known ? known.group ?? (a.status === "done" ? "finished" : "idle")
        : a.status === "blocked" ? "input" : "working";
      return {
        id: a.address, agent: a, terminal: a.address, tab: at?.tab, space: at?.space, program: a.program, status: a.status, since: a.since, group,
        title: at ? called(at.tab, label(at.tab, allPanes.find((p) => p.pane === a.pane), this.back[a.address]?.named), a.address) : a.title,
        ask: a.status !== "working" && known ? known.ask : "",
        selected: Boolean(at?.space.active && at.tab.active),
      };
    });
    const withAgent = new Set(list.map((a) => a.tab));
    for (const { tab, space } of tabs.values()) {
      if (withAgent.has(tab.id)) continue;
      const lead = allPanes.find((p) => p.tab === tab.id);
      out.push({ id: tab.id, agent: null, terminal: lead?.terminal ?? null, tab, space, program: lead?.program, status: null, since: null, group: "shell",
        title: called(tab, label(tab, lead)), ask: "", selected: space.active && tab.active });
    }
    return out;
  }

  go(s) {
    if (s.agent) run("pane.focus", { pane: s.agent.pane });
    else run("tab.select", { id: s.tab.id });
  }

  // A new space starts with a folder: the system's picker, then a box for its name
  // (mods/new-space). The + beside "Sessions", and cmd-shift-n (sessions.new-space).
  create(cx) {
    cx.spawn(async () => {
      const folder = await pickFolder({ prompt: "Start the space in" });
      if (folder) openOverlay({ mod: "new-space", kind: "popup", width: 460, height: 150, props: { folder } });
    });
  }

  // Something new to look at: it stopped, and the person has not opened it since. Or they marked it so.
  unread(s) {
    return Boolean(s.agent) && (this.seen[s.id] === UNREAD || (s.status !== "working" && this.seen[s.id] !== stopKey(s.agent)));
  }

  // A session a mark would show on. One set aside in Inactive is neither lit nor counted.
  markable(s) {
    return Boolean(s?.agent) && (this.review(s) || !this.inactive.includes(s.tab?.id));
  }

  // Marks a session unread, or read. A session's menu (sessions.unread-menu) does what it said
  // when it opened. cmd-shift-u (sessions.unread) turns the shown session's mark on or off: that
  // session is read as it is drawn, so only a mark makes it unread.
  mark(s, unread) {
    if (!this.markable(s)) return;
    this.seen[s.id] = unread ? UNREAD : stopKey(s.agent);
    localStorage.setItem("sessions.seen", JSON.stringify(this.seen));
  }

  // The unread sessions, the longest wait first. Ones set aside and reviews are left out.
  waiting(list) {
    return list.filter((s) => this.unread(s) && !this.inactive.includes(s.tab?.id) && !this.review(s))
      .sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  }

  // Goes to the longest wait. Opening it reads it, so the next press goes to the one after it.
  next() {
    const order = this.waiting(this.sessions());
    if (order.length) this.go(order[(order.findIndex((s) => s.selected) + 1) % order.length]);
  }

  // The rename keys, for the shown space and the shown session's tab.
  rename(what) {
    const space = spaces().find((s) => s.active);
    const session = this.sessions().find((s) => s.selected && s.tab);
    if (what === "space" && space) openOverlay(spaceBox(space));
    if (what === "tab" && session) openOverlay(tabBox(session));
  }

  // keys.json binds cmd-j to "sessions.next", and the pup (mods/pup) runs it on a click. The loop
  // wakes every few seconds so render can tell it is alive, and restart it if a reload killed it.
  listen(cx) {
    const turn = ++this.turn;
    this.beat = Date.now();
    cx.spawn(async (cx) => {
      for (;;) {
        this.pending ??= nextCommand();
        const command = await Promise.race([this.pending, cx.sleep(4000).then(() => null)]);
        if (turn !== this.turn) return;
        this.beat = Date.now();
        if (command === null) continue;
        this.pending = null;
        if (command === "next") this.next();
        else if (command === "new-space") this.create(cx);
        else if (command === "rename-space") this.rename("space");
        else if (command === "rename-tab") this.rename("tab");
        else if (command === "review") { this.shelve(); cx.notify(); }
        else if (command === "reopen") { this.reopen(this.closed[0]); cx.notify(); }
        // Reopen and Remove, in a closed session's menu and in its peek box.
        else if (command === "closed-reopen") { this.reopen(this.closed.find((entry) => entry.id === this.menuGone)); cx.notify(); }
        else if (command === "closed-remove") { this.forget(this.menuGone); cx.notify(); }
        else if (command === "unread") {
          const s = this.sessions().find((s) => s.selected && s.agent);
          this.mark(s, this.seen[s?.id] !== UNREAD);
          cx.notify();
        } else if (command === "unread-menu") { this.mark(this.sessions().find((s) => s.id === this.menuMark?.id), this.menuMark?.unread); cx.notify(); }
        else if (command === "todo") openOverlay(todoBox(this.sessions().find((s) => s.selected)));
      }
    });
  }

  // Notes what the person has looked at: the shown session, and any session first met already
  // stopped and not marked unread by Herdr ("done"), so a reload does not light the whole list.
  // One the person marked unread is looked at when they come to its tab, not while it stays shown.
  look(live, shown) {
    const came = this.shownTab !== undefined && this.shownTab !== (shown?.tab.id ?? null);
    this.shownTab = shown?.tab.id ?? null;
    const before = JSON.stringify(this.seen);
    for (const a of live) {
      const first = !this.met.has(a.address);
      this.met.add(a.address);
      const opened = a.address === shown?.id && (this.seen[a.address] === UNREAD ? came : a.status !== "working");
      const old = first && !(a.address in this.seen) && a.status !== "working" && a.status !== "done";
      if (opened || old) this.seen[a.address] = stopKey(a);
    }
    for (const address of Object.keys(this.seen)) if (!live.some((a) => a.address === address)) delete this.seen[address];
    const after = JSON.stringify(this.seen);
    if (after !== before) localStorage.setItem("sessions.seen", after);
  }

  // Puts a tab on `shelf` ("pinned" or "inactive"), or takes it off. A tab is on one at most:
  // a pin makes an inactive tab active again, and setting a pinned one aside unpins it.
  toggle(s, shelf, cx) {
    const id = s.tab?.id;
    if (!id) return;
    const on = this[shelf].includes(id);
    this.pinned = this.pinned.filter((p) => p !== id);
    this.inactive = this.inactive.filter((p) => p !== id);
    if (!on) this[shelf] = [...this[shelf], id];
    localStorage.setItem("sessions.pinned", JSON.stringify(this.pinned));
    localStorage.setItem("sessions.inactive", JSON.stringify(this.inactive));
    cx.notify();
  }

  fold(key, cx) {
    if (this.folded.has(key)) this.folded.delete(key);
    else this.folded.add(key);
    localStorage.setItem("sessions.folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  // A press on a row. `kind` is what the row can be dragged among: "pin" among the pins, "space"
  // among the spaces, "tab" for a session that can only go into Reviews (a pin can too), or nothing.
  press(e, kind, id) {
    this.drag = kind ? { kind, id, x: e.position.x, y: e.position.y } : null;
    this.drop = null;
    this.moving = false;
  }

  // Where a drop lands with the pointer on row `id`: above it or below it. True when that changed.
  aim(e, kind, id) {
    if (this.drag?.kind !== kind) return false;
    const after = (e.local_position?.y ?? 0) > (e.bounds?.height ?? 0) / 2;
    const moving = this.moving || Math.hypot(e.position.x - this.drag.x, e.position.y - this.drag.y) > SLOP;
    if (moving === this.moving && this.drop?.id === id && this.drop.after === after) return false;
    this.moving = moving;
    this.drop = { id, after };
    return true;
  }

  // A session dragged over Reviews would land there. Says whether one is.
  into() {
    if (this.drag === null || this.drag.kind === "space" || this.reviews[this.drag.id] === true) return false;
    this.moving = true;
    this.drop = { id: "reviews" };
    return true;
  }

  // Reviews' heading and rows take a dragged session. The move stops there, so the list's own
  // handler (adrift) only hears of moves over everything else.
  landing(el) {
    return el
      .on_mouse_move((e, cx) => {
        const was = this.drop?.id === "reviews";
        if (e.pressed_button !== "left" || !this.into()) return;
        cx.stop_propagation();
        if (!was) cx.notify();
      })
      .on_mouse_up("left", () => { this.into(); });
  }

  // A drag over the list, anywhere but Reviews: the press has travelled, and it would not land
  // in Reviews. True when that changed what shows.
  adrift(e) {
    if (this.drag === null || e.pressed_button !== "left") return false;
    const moving = this.moving || Math.hypot(e.position.x - this.drag.x, e.position.y - this.drag.y) > SLOP;
    const left = this.drop?.id === "reviews";
    if (moving === this.moving && !left) return false;
    this.moving = moving;
    if (left) this.drop = null;
    return true;
  }

  // Ends a drag: the row goes beside the one last pointed at, or into Reviews.
  release(cx) {
    const from = this.drag;
    const drop = this.drop;
    if (from === null) return;
    this.cancel(cx);
    if (drop?.id === "reviews") {
      this.place(from.id, true);
      return;
    }
    const lands = Boolean(drop) && drop.id !== from.id;
    if (!lands) return;
    const rest = (from.kind === "space" ? this.sections : this.pinned).filter((id) => id !== from.id);
    const at = rest.indexOf(drop.id) + (drop.after ? 1 : 0);
    rest.splice(at, 0, from.id);
    if (from.kind === "space") {
      // A kept space only changes its place in the list. An open one also moves among Herdr's
      // own, to where it now sits among the open ones.
      this.kept = rest.map((id) => this.kept.find((e) => e.id === id || `kept-${e.key}` === id)).filter(Boolean);
      this.keptText = JSON.stringify(this.kept);
      localStorage.setItem("sessions.kept", this.keptText);
      const open = spaces().map((space) => space.id);
      const index = rest.slice(0, at).filter((id) => open.includes(id)).length + 1;
      if (open.includes(from.id) && index !== open.indexOf(from.id) + 1) run("space.move", { id: from.id, index });
      return;
    }
    this.pinned = rest;
    localStorage.setItem("sessions.pinned", JSON.stringify(rest));
  }

  cancel(cx) {
    this.drag = null;
    this.drop = null;
    this.moving = false;
    cx.notify();
  }

  // Drag to reorder: press a pin or a space, release on or beside another of its kind.
  // The pressed row dims, and a bar shows the edge it would land on.
  droppable(el, kind, id, t) {
    const mine = this.moving && this.drag.kind === kind;
    const dragged = mine && this.drag.id === id;
    const land = mine && this.drop?.id === id && !dragged ? this.drop.after : null;
    return el.relative()
      .when(dragged, (row) => row.opacity(0.4))
      .when(land !== null, (row) => row.child(div().absolute().left(0).right(0).h(2).rounded(1).bg(t.accent)
        .when(land, (bar) => bar.bottom(-1)).when(!land, (bar) => bar.top(-1))))
      .on_mouse_move((e, cx) => { if (this.aim(e, kind, id)) cx.notify(); })
      .on_mouse_up("left", (e, cx) => {
        this.aim(e, kind, id);
        this.release(cx);
      });
  }

  // `shelf`: "pinned", "inactive" or "review" for a row listed there, null for an active one.
  row(t, s, now, shelf) {
    const pinned = shelf === "pinned";
    const away = shelf === "inactive";
    const pic = appIcon(s.program, 15, t);
    // Reviews has no Inactive: a review is closed, not set aside.
    const offer = Boolean(s.tab) && this.over === s.id && shelf !== "review";
    const pull = shelf === "review" ? pullOf(this.pulls[s.tab?.id]?.ask) : null;
    const lit = !away && this.unread(s);
    return v_flex().id(`session-${s.id}`).relative().ml(14).pl(8).pr(8).py(5).gap(2).rounded(7).flex_none()
      // The session on screen: an accent tint and a bar on its left edge. Hover grey is for the rest.
      .when(s.selected, (el) => el.bg(t.accent + "1f").child(div().absolute().left(0).top(5).bottom(5).w(3).rounded(2).bg(t.accent)))
      .when(!s.selected, (el) => el.hover((st) => st.bg(t.hover))).cursor_pointer()
      .when(Boolean(s.ask), (el) => el.tooltip(s.ask))
      .on_hover((hovered, cx) => {
        const over = hovered ? s.id : this.over === s.id ? null : this.over;
        if (over === this.over) return;
        this.over = over;
        cx.notify();
      })
      .on_mouse_down("left", (e) => {
        this.press(e, !s.tab || shelf === "review" ? null : pinned ? "pin" : "tab", s.tab?.id);
        if (e.click_count === 2 && s.tab) openOverlay(tabBox(s));
      })
      .when(pinned && Boolean(s.tab), (el) => this.droppable(el, "pin", s.tab?.id, t))
      .when(this.moving && this.drag?.kind === "tab" && this.drag.id === s.tab?.id, (el) => el.opacity(0.4))
      .when(shelf === "review", (el) => this.landing(el))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        if (!s.tab || !s.space) return;
        this.menuTab = s.tab.id;
        // Settled now: the session may stop or start again before the item is picked.
        this.menuMark = this.markable(s) ? { id: s.id, unread: !this.unread(s) } : null;
        openOverlay({ mod: "sessions-menu", kind: "popup", width: 200, props: { menu: "tab", tab: s.tab.id, space: s.space.id, rename: tabBox(s), todo: todoBox(s),
          ...(this.menuMark ? { unread: this.menuMark.unread ? "Mark as unread" : "Mark as read" } : {}),
          review: this.review(s) ? "Move out of Reviews" : "Move to Reviews" } });
      })
      .on_click(() => this.go(s))
      .child(h_flex().h(20).gap(7).items_center()
        .when(Boolean(pic), (el) => el.child(pic))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .when(Boolean(pull) && !s.title.includes(pull), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`#${pull}`)))
          .child(div().id(`session-title-${s.id}`).min_w(0).truncate().text_color(s.selected || lit ? t.foreground : t.muted)
            .when(s.selected, (el) => el.font_semibold()).child(s.title))
          .when(pinned && Boolean(s.space), (el) => el.child(div().flex_none().max_w(80).truncate().text_size(11.5).text_color(t.dim).child(s.space.name))))
        .when(Boolean(s.tab), (el) => el.child(h_flex().id(`session-pin-${s.id}`).size(18).flex_none().items_center().justify_center().rounded(5)
          .text_color(pinned ? t.accent : t.dim).when(!pinned, (b) => b.opacity(0.35)).hover((st) => st.bg(t.selected).text_color(t.foreground))
          .tooltip(pinned ? "Unpin" : "Pin to the top")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.toggle(s, "pinned", cx); })
          .child(svg("mods/workspace-chrome/pin.svg").size(11))))
        .when(offer, (el) => el.child(h_flex().id(`session-aside-${s.id}`).size(18).flex_none().items_center().justify_center().rounded(5)
          .text_color(away ? t.accent : t.muted).hover((st) => st.bg(t.selected).text_color(t.foreground))
          .tooltip(away ? "Move back to Active" : "Move to Inactive")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.toggle(s, "inactive", cx); })
          .child(svg("mods/workspace-chrome/archive.svg").size(12))))
        .when(!offer && s.since !== null, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(age(now - s.since))))
        .child(mark(t, s.status)));
  }

  // Where a space's next session should start: the folder it was made in. One made in the home
  // folder says nothing, so it is where most of its terminals work. Null when nothing says.
  start(space) {
    if (space.machine) return space.folder;
    if (space.folder && space.folder !== home()) return space.folder;
    const tabs = new Set(space.tabs.map((tab) => tab.id));
    const counts = new Map();
    for (const pane of panes()) if (tabs.has(pane.tab) && pane.cwd && pane.cwd !== home()) counts.set(pane.cwd, (counts.get(pane.cwd) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }

  // The spaces to list, in order. Herdr closes a space with its last tab, so the sidebar keeps
  // what it saw of each one: its name, and the folder its sessions start in. A kept space shows
  // as an empty section until its menu removes it. Open spaces follow Herdr's order among
  // themselves, and the kept ones hold their places between them.
  keep(live, cx) {
    const ids = new Set(live.map((s) => s.id));
    const same = (a, b) => a.folder === b.folder && a.machine === b.machine && Boolean(a.named) === Boolean(b.named) && (!a.named || a.name === b.name);
    const removed = shared("sessions.unkeep") ?? null;
    const kept = this.kept.filter((e) => ids.has(e.id) || e.key !== removed);
    const back = []; // spaces opened again from a kept one
    for (const s of live) {
      const was = kept.find((e) => e.id === s.id);
      const now = { id: s.id, name: s.name, named: s.named, folder: this.start(s) ?? was?.folder ?? (s.folder || home()), machine: s.machine ?? null };
      const at = was ? kept.indexOf(was) : kept.findIndex((e) => !ids.has(e.id) && same(e, now));
      if (at < 0) kept.push({ key: s.id, ...now });
      else kept[at] = { key: kept[at].key, ...now };
      if (!was && at >= 0) back.push(s.id);
    }
    // A kept one that an open space, or an earlier kept one, already stands for is dropped.
    const one = kept.filter((e, i) => ids.has(e.id) || !kept.some((o, j) => o !== e && (ids.has(o.id) || j < i) && same(o, e)));
    const open = live.map((s) => one.find((e) => e.id === s.id));
    let next = 0;
    const ordered = one.map((e) => (ids.has(e.id) ? open[next++] : e));
    // Until Herdr has read this computer's spaces, none of them is open yet: nothing is decided from that.
    if (!machines().some((m) => m.name === null && m.layout === "ready")) return ordered;
    if (removed !== null) cx.spawn(async () => { setShared("sessions.unkeep", null); });
    // Herdr puts a new space last. One opened again from a kept one goes back to its place.
    for (const id of back) {
      const index = one.filter((e) => ids.has(e.id)).findIndex((e) => e.id === id) + 1;
      if (index !== live.findIndex((s) => s.id === id) + 1) cx.spawn(async () => { run("space.move", { id, index }); });
    }
    const text = JSON.stringify(ordered);
    if (text !== this.keptText) {
      this.kept = ordered;
      this.keptText = text;
      localStorage.setItem("sessions.kept", text);
    }
    return ordered;
  }

  // A kept space: nothing is open in it. A click offers what to start in its folder, with no
  // folder dialog. Its menu is also the only thing that takes it off the list.
  keptRow(t, entry) {
    const id = `kept-${entry.key}`;
    const menu = { mod: "sessions-menu", kind: "popup", width: 216, height: 260, props: { menu: "kept", kept: entry } };
    const where = entry.folder.startsWith(home()) ? `~${entry.folder.slice(home().length)}` : entry.folder;
    return this.droppable(h_flex().id(`session-space-${id}`).h(32).pl(6).pr(4).gap(6).flex_none().items_center().rounded(8)
      .text_color(t.muted).hover((s) => s.bg(t.hover)).cursor_pointer().tooltip(`Nothing open here. Click to start a session in ${where}`)
      .on_mouse_down("left", (e) => this.press(e, "space", id)), "space", id, t)
      .on_click(() => openOverlay(menu))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay(menu);
      })
      .child(svg("mods/workspace-chrome/folder.svg").size(13).flex_none().text_color(t.dim))
      .child(div().flex_none().max_w(130).truncate().text_size(13.5).font_semibold().child(entry.name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(where))
      .child(h_flex().size(22).flex_none().items_center().justify_center().text_color(t.dim).child(svg("mods/workspace-chrome/plus.svg").size(13)));
  }

  // A space: its name and branch, how many of its sessions are unread, and a + for a new tab there.
  spaceRow(t, space, members, open) {
    const unread = members.filter((s) => this.unread(s) && !this.inactive.includes(s.tab?.id)).length;
    return h_flex().id(`session-space-${space.id}`).h(32).pl(6).pr(4).gap(6).flex_none().items_center().rounded(8)
      .bg(t.hover).text_color(t.foreground).hover((s) => s.bg(t.selected)).cursor_pointer()
      .when(space.real, (el) => this.droppable(el.on_mouse_down("left", (e) => this.press(e, "space", space.id)), "space", space.id, t))
      .on_click((_e, cx) => this.fold(space.id, cx))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        if (space.real) openOverlay({ mod: "sessions-menu", kind: "popup", width: 216, height: 260, props: { menu: "space", space: space.id, rename: spaceBox(space) } });
      })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none().text_color(t.dim))
      .child(div().flex_none().max_w(130).truncate().text_size(13.5).font_semibold().child(space.name))
      .child(h_flex().flex_1().min_w(0).gap(4).items_center().text_size(11.5).text_color(t.dim)
        .when(Boolean(space.branch), (el) => el.child(svg("mods/workspace-chrome/git-branch.svg").size(11).flex_none())
          .child(div().min_w(0).truncate().child(space.branch))))
      .when(unread > 0, (el) => el.child(badge(t, unread)))
      .when(!open, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(members.length))))
      .when(Boolean(space.real), (el) => el.child(h_flex().id(`session-space-new-${space.id}`).size(22).flex_none().items_center().justify_center().rounded(6)
        .text_color(t.dim).hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip("New tab")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (!space.active) run("space.select", { id: space.id });
          openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });
        })
        .child(svg("mods/workspace-chrome/plus.svg").size(13))));
  }

  pinnedRow(t, members, open) {
    const unread = members.filter((s) => this.unread(s)).length;
    return h_flex().id("session-pinned").h(32).pl(6).pr(8).gap(6).flex_none().items_center().rounded(8)
      .bg(t.hover).text_color(t.foreground).hover((s) => s.bg(t.selected)).cursor_pointer()
      .on_click((_e, cx) => this.fold("pinned", cx))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none().text_color(t.dim))
      .child(svg("mods/workspace-chrome/pin.svg").size(12).flex_none().text_color(t.accent))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().child("Pinned"))
      .when(unread > 0, (el) => el.child(badge(t, unread)))
      .when(!open, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(members.length))));
  }

  // "Reviews", with Clear when some are done with: stopped, and looked at since. Clear closes
  // their tabs on a second press. A tab goes only when every session in it is done with.
  // The heading shows with nothing under it too, so the place is there to find. Its + asks for
  // a pull request to review, and it lights up under a session dragged onto it.
  reviewsRow(t, members, open) {
    const unread = members.filter((s) => this.unread(s)).length;
    const over = (s) => !s.agent || (s.status !== "working" && s.status !== "blocked" && this.seen[s.id] === stopKey(s.agent));
    const done = [...new Set(members.map((s) => s.tab.id))].filter((id) => members.filter((s) => s.tab.id === id).every(over));
    return this.landing(h_flex().id("session-reviews").h(32).pl(6).pr(4).gap(6).flex_none().items_center().rounded(8))
      .bg(this.moving && this.drop?.id === "reviews" ? t.accent + "33" : t.hover).text_color(t.foreground).hover((s) => s.bg(t.selected)).cursor_pointer()
      .on_click((_e, cx) => this.fold("reviews", cx))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none().text_color(t.dim))
      .child(svg("mods/workspace-chrome/git-compare.svg").size(12).flex_none().text_color(t.accent))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().child("Reviews"))
      .when(unread > 0, (el) => el.child(badge(t, unread)))
      .when(members.length === 0, (el) => el.tooltip("Nothing here yet. + starts a review. Drag a session here, or right-click it, to move one in."))
      .when(!open || members.length === 0, (el) => el.child(div().flex_none().pr(4).text_size(11.5).text_color(t.dim).child(String(members.length))))
      .when(done.length > 0, (el) => el.child(h_flex().id("session-reviews-clear").h(22).px(7).flex_none().items_center().rounded(6)
        .text_size(11.5).text_color(this.clearing ? t.blocked : t.dim).hover((s) => s.bg(t.selected).text_color(this.clearing ? t.blocked : t.foreground))
        .tooltip("Close the reviews you have looked at since they stopped")
        .on_hover((hovered, cx) => { if (!hovered && this.clearing) { this.clearing = false; cx.notify(); } })
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (this.clearing) for (const id of done) run("tab.close", { id, confirmed: true });
          this.clearing = !this.clearing;
          cx.notify();
        })
        .child(this.clearing ? `Close ${done.length}?` : `Clear ${done.length}`)))
      .child(h_flex().id("session-reviews-new").size(22).flex_none().items_center().justify_center().rounded(6)
        .text_color(t.dim).hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip("Review a pull request")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          openOverlay({ mod: "review-new", kind: "popup", width: 460, height: 150, props: { where: spaces().find((s) => s.active)?.name ?? null } });
        })
        .child(svg("mods/workspace-chrome/plus.svg").size(13)));
  }

  // "Closed": it starts folded, so "closed" among the folded keys means it is open.
  closedRow(t, open) {
    return h_flex().id("session-closed").h(32).pl(6).pr(8).gap(6).flex_none().items_center().rounded(8)
      .text_color(t.muted).hover((s) => s.bg(t.hover)).cursor_pointer()
      .tooltip("Sessions that closed. Click one to peek at it, right-click to reopen or remove it. cmd-shift-t reopens the last one")
      .on_click((_e, cx) => this.fold("closed", cx))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none().text_color(t.dim))
      .child(svg("mods/workspace-chrome/clock.svg").size(12).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().child("Closed"))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(this.closed.length)))
      // The trash button: the first press asks, the second takes every closed session off the list.
      .child(h_flex().id("session-closed-clear").h(22).min_w(22).px(4).flex_none().items_center().justify_center().rounded(6)
        .text_size(11.5).text_color(this.wiping ? t.blocked : t.dim).hover((s) => s.bg(t.selected).text_color(this.wiping ? t.blocked : t.foreground))
        .tooltip("Remove every closed session from this list")
        .on_hover((hovered, cx) => { if (!hovered && this.wiping) { this.wiping = false; cx.notify(); } })
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          const sure = this.wiping;
          this.wiping = !sure;
          if (sure) for (const entry of this.closed) this.forget(entry.id);
          cx.notify();
        })
        .child(this.wiping ? `Remove ${this.closed.length}?` : svg("mods/sessions/trash.svg").size(13)));
  }

  // A closed session: the name its row had, its space, and how long ago it went. A click peeks
  // at it, and a right-click opens its menu: neither brings it back.
  goneRow(t, entry, now) {
    const space = this.kept.find((e) => e.key === entry.space)?.name;
    const peek = { mod: "closed-peek", kind: "popup", width: 460, height: 360, props: { id: entry.id, title: entry.title, space: space ?? null,
      folder: entry.cwd.startsWith(home()) ? `~${entry.cwd.slice(home().length)}` : entry.cwd, age: age(now - entry.at) } };
    return h_flex().id(`session-closed-${entry.id}`).h(30).ml(14).pl(8).pr(8).gap(7).flex_none().items_center().rounded(7)
      .text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .tooltip("Click to peek. Right-click to reopen or remove")
      .on_click(() => {
        this.menuGone = entry.id;
        openOverlay(peek);
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        this.menuGone = entry.id;
        openOverlay({ mod: "sessions-menu", kind: "popup", width: 200, props: { menu: "gone", peek } });
      })
      .child(div().flex_1().min_w(0).truncate().child(entry.title))
      .when(Boolean(space), (el) => el.child(div().flex_none().max_w(80).truncate().text_size(11.5).text_color(t.dim).child(space)))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(age(now - entry.at)));
  }

  // "Active" or "Inactive" over a space's rows. Inactive folds on a click.
  sectionLabel(t, space, which, count) {
    const away = which === "inactive";
    const key = `inactive:${space.id}`;
    return h_flex().id(`session-${which}-${space.id}`).mt(4).h(22).pl(22).pr(8).gap(6).flex_none().items_center().text_size(10.5).text_color(away ? t.dim : t.muted)
      .when(away, (el) => el.cursor_pointer().hover((st) => st.text_color(t.foreground)).on_click((_e, cx) => this.fold(key, cx))
        .child(svg(`mods/workspace-chrome/chevron-${this.folded.has(key) ? "right" : "down"}.svg`).size(10).flex_none()))
      .when(!away, (el) => el.child(div().size(5).flex_none().rounded_full().bg(t.accent)))
      .child(div().font_semibold().truncate().child(which.toUpperCase()))
      .child(div().text_color(t.dim).child(String(count)));
  }

  // Files and Changes: the side panel's two faces. Clicking the shown one closes it.
  // Whether a session has replied yet: a new one has nothing for the right panel. brief.py is
  // asked each time the session's state changes until it says yes. Null while it has not answered.
  spoken(a, cx) {
    const known = this.spoke[a.address];
    if (known?.said) return true;
    const key = stopKey(a);
    if (known?.key === key && (known.said === false || Date.now() - known.asked < 20000)) return known.said ?? null;
    this.spoke[a.address] = { key, asked: Date.now() };
    cx.spawn(async (cx) => {
      // A read that fails says nothing: `said` stays unknown, and the session is asked again.
      let said;
      try { said = JSON.parse((await exec("python3", [BRIEF, a.address], { timeout: 15000 })).stdout).blank === false; } catch {}
      this.spoke[a.address] = { key, asked: Date.now(), said };
      cx.notify();
      if (said === undefined) {
        await cx.sleep(20500);
        cx.notify();
      }
    });
    return null;
  }

  render(cx) {
    const t = theme();
    const live = agents();
    for (const address of Object.keys(this.info)) if (!live.some((a) => a.address === address)) delete this.info[address];
    const stale = live.filter((a) => a.status !== "working" && this.info[a.address]?.key !== stopKey(a));
    // A read that never came back (its task went with a layout change) is given up on after 15s.
    if (stale.length && Date.now() - this.reading > 15000 && !checking()) this.read(stale.map((a) => ({ address: a.address, key: stopKey(a), status: a.status })), cx);

    if (Date.now() - this.beat > 12000) this.listen(cx);
    const here = spaces();
    const asked = shared("sessions.review-new");
    if (asked) this.begin(asked, cx);
    if (this.expect) this.adopt(here);
    // Until Herdr has read this computer's spaces, an agent that is not listed may only be not listed yet.
    if (machines().some((m) => m.name === null && m.layout === "ready")) {
      for (const address of Object.keys(this.opened)) if (!live.some((a) => a.address === address)) delete this.opened[address];
      for (const address of Object.keys(this.issues)) if (!live.some((a) => a.address === address)) delete this.issues[address];
    }
    const mine = live.filter((a) => this.reviews[a.tab] === true);
    this.openers(live.filter((a) => a.program?.key === "claude"), cx);
    // A review started elsewhere names its pull request in the command that opened it.
    for (const a of mine) {
      const ask = this.pulls[a.tab] ? null : askOf(this.opened[a.address]?.review);
      if (ask) this.pulls[a.tab] = { ask };
    }
    this.comebacks(live.filter((a) => a.program?.key === "claude"), cx);
    this.entitle(this.sessions(), cx);
    const list = this.sessions();
    // What is kept about tabs that have gone. Until every computer's spaces are read, a tab that
    // is not listed may only be not listed yet.
    if (machines().every((m) => m.layout === "ready")) {
      this.shut(list);
      const gone = (id) => !list.some((s) => s.tab?.id === id);
      const marks = Object.keys(this.reviews).filter(gone);
      for (const id of marks) delete this.reviews[id];
      if (marks.length) localStorage.setItem("sessions.reviews", JSON.stringify(this.reviews));
      for (const id of Object.keys(this.pulls).filter(gone)) delete this.pulls[id];
    }
    const pulls = JSON.stringify(this.pulls);
    if (pulls !== this.pullsText) {
      this.pullsText = pulls;
      localStorage.setItem("sessions.pulls", pulls);
    }
    this.authors(list.filter((s) => this.review(s)), cx);
    // Until Herdr has read this computer's spaces, sessions are missing and none shows as the shown
    // one: nothing is read or forgotten from that.
    if (machines().some((m) => m.name === null && m.layout === "ready")) this.look(live, list.find((s) => s.selected && s.agent));
    // The toast (mods/alert) names an agent the way this list does, and says who has the ball.
    const names = JSON.stringify(Object.fromEntries(list.filter((s) => s.agent).map((s) => [s.id, { name: s.title, space: s.space?.name ?? null, program: s.program?.name ?? null,
      ask: s.ask, ball: NEEDS_YOU.has(s.group) ? "you" : s.group === "others" ? "other" : null }])));
    // The pup (mods/pup) holds a ball while any session is unread, with how many beside it.
    const waiting = this.waiting(list);
    const queue = JSON.stringify(waiting.map((s) => s.id));
    if (names !== this.names || queue !== this.queue) {
      this.names = names;
      this.queue = queue;
      cx.spawn(async () => {
        setShared("sessions.names", JSON.parse(names));
        setShared("sessions.waiting", JSON.parse(queue));
      });
    }
    // The right panel (mods/brief) shows only while the shown tab has an agent that has replied.
    // Until brief.py has said which, the panel stays as it is.
    const brief = findNode(layout(), "brief");
    const shown = list.find((s) => s.selected && s.agent);
    const wanted = (shown ? this.spoken(shown.agent, cx) : false) ?? !brief?.hidden;
    if (brief && Boolean(brief.hidden) !== wanted) this.briefAsked = null;
    else if (brief && this.briefAsked !== wanted) {
      this.briefAsked = wanted;
      cx.spawn(async () => { run(wanted ? "layout.show" : "layout.hide", { id: "brief" }); });
    }
    const latest = (a, b) => (b.since ?? 0) - (a.since ?? 0);
    const away = new Set(this.inactive);
    const pins = new Set(this.pinned);
    const pinnedRows = this.pinned.flatMap((id) => list.filter((s) => s.tab?.id === id));
    const unpinned = list.filter((s) => !s.tab || !pins.has(s.tab.id));
    const reviews = unpinned.filter((s) => this.review(s)).sort(latest);
    const rest = unpinned.filter((s) => !this.review(s));
    const sections = this.keep(here, cx).map((entry) => {
      const space = here.find((s) => s.id === entry.id);
      if (!space) return { kept: entry, space: { id: `kept-${entry.key}` }, members: [] };
      return { space: { id: space.id, name: space.name, branch: space.branch, active: space.active, real: true }, members: rest.filter((s) => s.space?.id === space.id) };
    });
    this.sections = sections.map((section) => section.space.id);
    const loose = rest.filter((s) => !s.space);
    if (loose.length) sections.push({ space: { id: "none", name: "No space", branch: null, active: false, real: false }, members: loose });
    for (const section of sections) {
      section.active = section.members.filter((s) => !away.has(s.tab?.id)).sort(latest);
      section.inactive = section.members.filter((s) => away.has(s.tab?.id)).sort(latest);
    }
    const ordered = [...pinnedRows, ...sections.flatMap((section) => [...section.active, ...section.inactive]), ...reviews];
    setAgentOrder(ordered.filter((s) => s.agent).map((s) => s.agent.address));

    const sidebar = findNode(layout(), "sidebar");
    if (typeof sidebar?.size?.px === "number" && sidebar.size.px < 160) {
      // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
      return v_flex().id("sessions-rail").size_full().min_h(0).pt(6).gap(2).overflow_y_scrollbar().mode("hover")
        .children(ordered.map((s, i) => h_flex().flex_none().justify_center().child(h_flex().id(`session-${s.id}`).w(36).h(26).px(1).gap(3)
          .rounded(6).flex_none().items_center().when(s.selected, (el) => el.bg(t.accent + "33")).when(!s.selected, (el) => el.hover((st) => st.bg(t.hover)))
          .tooltip(s.ask ? `${s.title} · ${s.ask}` : s.title).on_click(() => this.go(s))
          .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(s.program, 15, t) ?? div().text_color(t.muted).child(String(i + 1))))
          .child(mark(t, s.status)))));
    }

    const now = Date.now();
    return v_flex().size_full().min_h(0).text_size(13)
      // A release outside the list never arrives there, so the drag ends on the next move that reports no button held.
      .on_window_mouse_move((e, cx) => {
        if (this.drag === null || e.pressed_button === "left") return;
        this.cancel(cx);
      })
      .child(h_flex().h(30).flex_none().ml(8).mr(6).mt(6).pl(8).gap(6).items_center().text_size(11.5).font_medium().text_color(t.dim)
        .child("Sessions")
        .child(div().opacity(0.8).child(String(list.length)))
        .when(waiting.length > 0, (el) => el.child(div().text_color(t.blocked).child(`${waiting.length} unread`)))
        .child(div().flex_1())
        .child(h_flex().id("sessions-space-new").size(24).flex_none().items_center().justify_center().rounded(6)
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("New space in a folder (cmd-shift-n)")
          .on_click((_e, cx) => this.create(cx)).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().id("sessions-list").flex_1().min_h(0).px(8).pb(8).overflow_y_scrollbar().mode("hover")
        // A release beside the rows still drops.
        .on_mouse_up("left", (_e, cx) => this.release(cx))
        .on_mouse_move((e, cx) => { if (this.adrift(e)) cx.notify(); })
        .children((pinnedRows.length ? [this.pinnedRow(t, pinnedRows, !this.folded.has("pinned")),
          ...(this.folded.has("pinned") ? [] : pinnedRows.map((s) => this.row(t, s, now, "pinned")))] : []).concat(sections.flatMap(({ space, members, active, inactive, kept }) => {
          if (kept) return [div().flex_none().h(1).mx(2).mt(10).mb(8).bg(t.border), this.keptRow(t, kept)];
          if (this.folded.has(space.id)) return [div().flex_none().h(1).mx(2).mt(10).mb(8).bg(t.border), this.spaceRow(t, space, members, false)];
          return [div().flex_none().h(1).mx(2).mt(10).mb(8).bg(t.border),
            this.spaceRow(t, space, members, true),
            ...(active.length ? [this.sectionLabel(t, space, "active", active.length), ...active.map((s) => this.row(t, s, now, null))] : []),
            ...(inactive.length ? [this.sectionLabel(t, space, "inactive", inactive.length),
              ...(this.folded.has(`inactive:${space.id}`) ? [] : inactive.map((s) => this.row(t, s, now, "inactive")))] : [])];
        })).concat([div().flex_none().h(1).mx(2).mt(10).mb(8).bg(t.border), this.reviewsRow(t, reviews, !this.folded.has("reviews")),
          ...(this.folded.has("reviews") ? [] : reviews.map((s) => this.row(t, s, now, "review")))])
          .concat(this.closed.length ? [div().flex_none().h(1).mx(2).mt(10).mb(8).bg(t.border), this.closedRow(t, this.folded.has("closed")),
            ...(this.folded.has("closed") ? this.closed.map((entry) => this.goneRow(t, entry, now)) : [])] : [])));
  }
}
