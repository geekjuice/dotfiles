// Go to a tab, space, agent, artifact or worktree (cmd-p). Spaces stay in sidebar
// order. Type to filter (every word must match), ↑/↓ and Enter to go, ctrl+d
// closes the selected tab, Esc leaves. While typing, the focused repo's git
// worktrees that have no space are listed too: Enter opens one as a space.
// So are Claude artifacts: Enter goes to the session one came from and opens it
// in the browser.
// The last rows make new work: a tab named what you typed, a worktree made by
// worktrunk (`wt switch`, so its hooks run) opened as a space running claude,
// a space. cmd+Enter makes the worktree whatever is selected.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, spaces, panes, focused, terminals, run, exec, checking, theme, settings, props, closeOverlay, shared, setShared } from "herdr";

// A tab's name as the sessions sidebar shows it: the tab's own name when it has one, else the
// title its agent set (the Claude session's name), else the program. Keep in step with
// `label` in mods/sessions/main.js.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

const AGENT = ["claude"];
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// Space colors, kept by space id in shared "space.colors": a theme
// color name ("ansi6") or a picked #rrggbb. A space seen without one gets
// the theme color fewest spaces use, once; every mod does the same in the
// same order, so they agree, and adding or renaming spaces moves nothing.
const PROJECT_COLORS = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
function spaceColors() {
  const ids = new Set(spaces().map((p) => p.id));
  const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
  let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
  for (const p of spaces()) {
    if (kept[p.id] || p.name === "~") continue;
    const uses = (c) => Object.values(kept).filter((v) => v === c).length;
    kept[p.id] = PROJECT_COLORS.reduce((best, c) => (uses(c) < uses(best) ? c : best));
    changed = true;
  }
  if (changed) setShared("space.colors", kept);
  return kept;
}
function spaceColor(t, p) {
  if (p.name === "~") return t.dim;
  const c = spaceColors()[p.id] ?? PROJECT_COLORS[0];
  return c.startsWith("#") ? c : (MARK[c] ?? t[c]);
}

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]️?⃣|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=️)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))️?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:‍\p{Extended_Pictographic}️?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}‍])/u;
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

const matches = (f, text) => f.split(/\s+/).every((word) => text.includes(word));
const inside = (p, dir) => p === dir || p.startsWith(dir + "/");
const base = (path) => path.split("/").at(-1);
const plain = (s) => (s ?? "").replace(/\x1b\[[0-9;]*m/g, "").trim();

// Where a space is now: its first terminal's live folder, else where it was made.
function spaceFolder(s, all) {
  const tabs = new Set(s.tabs.map((c) => c.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null;
}

async function git(cwd, args) {
  const r = await exec("git", args, { cwd });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim() };
}

// The main checkout of the repo a folder is in; null outside git.
async function repoOf(folder) {
  if (!folder) return null;
  const r = await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!r.ok) return null;
  return r.out.endsWith("/.git") ? r.out.slice(0, -5) : r.out;
}

// Every checkout of the repo, most recently committed first: { path, branch, at }.
// `wt list` gives the same and more, but takes seconds on a big repo.
async function checkouts(repo) {
  const [list, refs] = await Promise.all([
    git(repo, ["worktree", "list", "--porcelain"]),
    git(repo, ["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"]),
  ]);
  if (!list.ok) return [];
  const when = new Map(refs.out.split("\n").map((l) => l.split("\t")).map(([b, at]) => [b, Number(at) || 0]));
  const out = [];
  for (const block of list.out.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, at: branch ? (when.get(branch) ?? 0) : 0 });
  }
  return out.sort((a, b) => b.at - a.at);
}

export default class Go extends View {
  init(_props, cx) {
    this.filter = "";
    this.input = InputState.new({ placeholder: "Go to a tab, space, agent, artifact or worktree…" });
    this.input.on("change", (_e, cx) => {
      this.filter = this.input.value();
      this.error = "";
      this.at = this.filter ? 0 : null;
      cx.notify();
    });
    this.input.on("submit", (e, cx) => {
      const typed = this.filter.trim();
      if (e.secondary) {
        if (typed && this.repo) this.create(typed, cx);
        return;
      }
      this.go(this.pickable()[this.at], cx);
    });
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.at = null;
    this.scroll = 0;
    this.handle = cx.focus_handle();
    this.repo = null;
    this.worktrees = [];
    this.busy = null;
    this.error = "";
    if (checking()) return;
    cx.spawn(async (cx) => {
      const shown = spaces().find((s) => s.active);
      this.repo =
        (await repoOf(focused()?.cwd)) ??
        (shown && (await repoOf(spaceFolder(shown, panes())))) ??
        localStorage.getItem("go.repo");
      if (this.repo) {
        localStorage.setItem("go.repo", this.repo);
        this.worktrees = await checkouts(this.repo);
      }
      cx.notify();
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  // Worktrees some space already shows: its first terminal is in it (the deepest checkout wins).
  shownWorktrees() {
    const all = panes();
    const out = new Set();
    for (const s of spaces()) {
      const at = spaceFolder(s, all);
      if (!at) continue;
      const owner = this.worktrees.filter((c) => inside(at, c.path)).sort((a, b) => b.path.length - a.path.length)[0];
      if (owner) out.add(owner.path);
    }
    return out;
  }

  rows() {
    const f = this.filter.trim().toLowerCase();
    const typed = this.filter.trim();
    const all = agents();
    const live = terminals().filter((x) => x.state === "live");
    const lanes = panes();
    const teamOf = (addrs) => {
      let n = 0;
      const walk = (a) => live.filter((x) => x.parent === a).forEach((k) => (n++, walk(k.address)));
      addrs.forEach(walk);
      return n;
    };
    const out = [];
    for (const w of spaces()) {
      const ctxs = w.tabs
        .map((ctx) => {
          const mine = all.filter((a) => a.tab === ctx.id);
          const lead = lanes.find((p) => p.pane === mine[0]?.pane) ?? lanes.find((p) => p.tab === ctx.id);
          return { w, ctx, mine, name: label(ctx, lead), team: teamOf(mine.map((a) => a.address)) };
        })
        .filter((c) => matches(f, [w.name, w.branch ?? "", c.name, c.ctx.name, ...c.mine.map((a) => a.program?.name ?? "")].join(" ").toLowerCase()));
      if (!ctxs.length) continue;
      out.push({ kind: "head", w });
      for (const c of ctxs) out.push({ kind: "ctx", ...c });
    }
    // The Services strip (mods/services) publishes its terminals; picking one asks it to show that terminal.
    const services = (shared("services.list") ?? []).filter((v) => matches(f, `service ${v.title} ${v.name}`.toLowerCase()));
    if (services.length) out.push({ kind: "svchead" });
    for (const v of services) out.push({ kind: "svc", v });
    if (!f) {
      out.push({ kind: "new", name: "" });
      out.push({ kind: "space" });
      return out;
    }
    const shown = this.shownWorktrees();
    const wts = this.worktrees.filter((c) => !shown.has(c.path) && matches(f, `${c.branch ?? ""} ${base(c.path)}`.toLowerCase()));
    if (wts.length) out.push({ kind: "wthead" });
    for (const c of wts) out.push({ kind: "wt", c });
    // The Artifacts list (mods/artifacts) publishes what it found, with the pane of each one's session.
    const arts = (shared("artifacts.list") ?? []).filter((a) => matches(f, `artifact ${a.title} ${a.session ?? ""}`.toLowerCase()));
    if (arts.length) out.push({ kind: "arthead" });
    for (const a of arts) out.push({ kind: "art", a });
    const newTab = { kind: "new", name: typed };
    const newWorktree = this.repo && !/\s/.test(typed) && !typed.startsWith("-") && !this.worktrees.some((c) => c.branch === typed) ? { kind: "newwt", branch: typed } : null;
    // A slash reads as a branch (fix/login), anything else as a tab name.
    if (newWorktree && typed.includes("/")) out.push(newWorktree, newTab);
    else out.push(newTab, ...(newWorktree ? [newWorktree] : []));
    out.push({ kind: "space" });
    return out;
  }

  pickable() {
    return this.rows().filter((r) => r.kind !== "head" && r.kind !== "wthead" && r.kind !== "svchead" && r.kind !== "arthead");
  }

  go(r, cx) {
    if (!r || this.busy) return;
    if (r.kind === "newwt") return this.create(r.branch, cx);
    this.close();
    if (r.kind === "ctx") run("tab.select", { id: r.ctx.id });
    else if (r.kind === "wt") run("space.new", { folder: r.c.path });
    else if (r.kind === "new") run("tab.new", r.name ? { name: r.name } : {});
    else if (r.kind === "space") run("space.new", { machine: "" });
    else if (r.kind === "svc") run(`services.show-${r.v.name}`);
    else if (r.kind === "art") {
      // The pane was published a while ago and may have closed since.
      if (panes().some((p) => p.pane === r.a.pane)) run("pane.focus", { pane: r.a.pane });
      exec("open", [r.a.url]);
    }
  }

  create(branch, cx) {
    if (this.busy) return;
    this.busy = branch;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const repo = this.repo;
      const known =
        /^(pr|mr):|:\/\//.test(branch) ||
        (await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).ok ||
        (await git(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`])).ok;
      let r;
      try {
        r = await exec("wt", ["switch", ...(known ? [] : ["--create"]), branch, "--no-cd", "--format", "json", "-y"], { cwd: repo, timeout: 600_000 });
      } catch (error) {
        r = { code: -1, stdout: "", stderr: String(error) };
      }
      // wt prints its result even when a later step fails; a worktree it made still opens.
      let made = null;
      try { made = JSON.parse(r.stdout); } catch {}
      if (made?.path) {
        this.close();
        run("space.new", { folder: made.path, argv: AGENT });
        return;
      }
      const lines = plain(r.stderr).split("\n").filter(Boolean);
      this.error = lines.find((l) => l.startsWith("✗")) ?? lines.at(-1) ?? `wt exited with ${r.code}`;
      this.busy = null;
      cx.notify();
    });
  }

  glyph(t, st) {
    if (st === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
    return div().w(12).flex_none().text_color(t[st] ?? t.dim).child(st === "idle" ? "○" : st ? "●" : "·");
  }

  render() {
    const t = theme();
    const rows = this.rows();
    const pickable = rows.filter((r) => r.kind !== "head" && r.kind !== "wthead" && r.kind !== "svchead" && r.kind !== "arthead");
    // Opens on where you are.
    if (this.at === null) this.at = Math.max(0, pickable.findIndex((r) => r.kind === "ctx" && r.w.active && r.ctx.active));
    this.at = Math.min(this.at, pickable.length - 1);
    const sel = pickable[this.at];
    // One continuous strip: each row (and the group title before it) at a fixed
    // y. Scrolling moves the strip only as far as it takes to keep the selected
    // row in view, so the arrows can't run the selection off the list.
    const H = { head: 29, wthead: 29, svchead: 29, arthead: 29, new: 36, ctx: 32, wt: 32, newwt: 32, space: 32 };
    const tops = [];
    let y = 0;
    rows.forEach((r) => { tops.push(y); y += H[r.kind] ?? 32; });
    const total = y;
    const height = Math.min(320, this.listHeight ?? 320);
    const fixed = total > height;
    const maxScroll = Math.max(0, total - height);
    this.scroll = Math.max(0, Math.min(this.scroll, maxScroll));
    const si = rows.indexOf(sel);
    if (si >= 0) {
      if (tops[si] < this.scroll) this.scroll = tops[si];
      if (tops[si] + (H[sel.kind] ?? 32) > this.scroll + height) this.scroll = tops[si] + (H[sel.kind] ?? 32) - height;
    }
    const place = (el, i) =>
      fixed
        ? el.absolute().left(0).right(0).top(tops[i] - this.scroll).bottom(height - (tops[i] + (H[rows[i].kind] ?? 32) - this.scroll))
        : el;
    const visible = (i) => !fixed || (tops[i] + (H[rows[i].kind] ?? 32) > this.scroll && tops[i] < this.scroll + height);

    const heading = (icon, label, detail) =>
      h_flex().px(10).pt(10).pb(3).gap(8).items_center().text_size(11).font_semibold().text_color(t.dim)
        .child(icon)
        .child(label)
        .when(Boolean(detail), (el) => el.child(div().flex_1().min_w(0).truncate().font_normal().child(detail)));

    const action = (r, id, label, detail) =>
      h_flex()
        .id(id)
        .mx(4)
        .when(r.kind === "new", (el) => el.mt(4))
        .px(10)
        .h(32)
        .items_center()
        .rounded(7)
        .gap(8)
        .text_color(t.muted)
        .cursor_pointer()
        .when(r === sel, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.go(r, cx))
        .child(div().w(12).child("+"))
        .child(div().flex_1().min_w(0).truncate().child(label))
        .when(Boolean(detail), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(detail)));

    const row = (r) => {
      if (r.kind === "head") {
        return heading(
          h_flex().size(18).rounded(5).bg(spaceColor(t, r.w)).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(spaceAvatar(r.w.name)),
          r.w.name,
          r.w.branch && r.w.branch !== r.w.name ? r.w.branch : "",
        );
      }
      if (r.kind === "wthead") return heading(svg("mods/workspace-chrome/git-branch.svg").size(14).text_color(t.dim), "Worktrees", this.repo ? base(this.repo) : "");
      if (r.kind === "svchead") return heading(svg("mods/workspace-chrome/panel-bottom.svg").size(14).text_color(t.dim), "Services", "");
      if (r.kind === "arthead") return heading(svg("mods/workspace-chrome/file-text.svg").size(14).text_color(t.dim), "Artifacts", "");
      if (r.kind === "svc") return action(r, `go-svc-${r.v.name}`, r.v.title, r.v.open ? "open" : "not open");
      if (r.kind === "new") return action(r, "go-new", r.name ? `new tab "${r.name}"` : "new tab");
      if (r.kind === "space") return action(r, "go-space", "new space");
      if (r.kind === "newwt") {
        const making = this.busy === r.branch;
        return action(r, "go-newwt", making ? `making worktree ${r.branch}…` : `new worktree ${r.branch}`, making ? "" : "wt switch · claude");
      }
      const on = r === sel;
      if (r.kind === "wt") {
        return h_flex()
          .id(`go-wt-${r.c.path}`)
          .mx(4)
          .px(10)
          .h(32)
          .rounded(7)
          .gap(10)
          .items_center()
          .cursor_pointer()
          .when(on, (el) => el.bg(t.hover))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.go(r, cx))
          .child(svg("mods/workspace-chrome/git-branch.svg").size(12).flex_none().text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.c.branch ?? "detached"))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(base(r.c.path)));
      }
      if (r.kind === "art") {
        return h_flex()
          .id(`go-art-${r.a.url}`)
          .mx(4)
          .px(10)
          .h(32)
          .rounded(7)
          .gap(10)
          .items_center()
          .cursor_pointer()
          .when(on, (el) => el.bg(t.hover))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.go(r, cx))
          .child(svg("mods/workspace-chrome/file-text.svg").size(12).flex_none().text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.a.title))
          .when(Boolean(r.a.session), (el) => el.child(div().flex_none().max_w(240).truncate().text_size(11).text_color(t.dim).child(r.a.session)));
      }
      const who = r.mine.map((a) => a.program?.name ?? "agent").join(" · ");
      const here = r.w.active && r.ctx.active;
      return h_flex()
        .id(`go-${r.ctx.id}`)
        .mx(4)
        .px(10)
        .h(32)
        .rounded(7)
        .gap(10)
        .items_center()
        .cursor_pointer()
        .when(on, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.go(r, cx))
        .child(this.glyph(t, r.ctx.status))
        .child(div().flex_1().truncate().text_color(t.foreground).when(here, (d) => d.font_semibold()).child(r.name))
        .when(r.ctx.status === "blocked", (el) => el.child(div().text_size(11).text_color(t.blocked).child("needs you")))
        .when(r.ctx.status === "done", (el) => el.child(div().text_size(11).text_color(t.done).child("finished")))
        .child(div().text_size(11).text_color(t.dim).child(who + (r.team ? `  +${r.team}` : "")));
    };

    return v_flex()
      .id("go")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(18)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .on_key_down((e, cx) => {
        const k = e.key;
        if (k === "escape") return this.close();
        if (k === "down") this.at = (this.at + 1) % pickable.length;
        else if (k === "up") this.at = (this.at + pickable.length - 1) % pickable.length;
        else if (k === "d" && e.modifiers.control) {
          if (sel?.kind === "ctx") {
            this.close();
            run("tab.close", { id: sel.ctx.id });
          }
        } else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Go to…")).child(div().id("go-esc").px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.close()).child("Esc")))
      .child(
        h_flex().h(36).flex_none().px(10).gap(8).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
          .child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.dim))
          .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)),
      )
      .child(
        v_flex()
          .id("go-list")
          .on_size_change((size, cx) => {
            this.listHeight = size.height / settings().zoom;
            cx.notify();
          })
          .h(Math.min(320, total))
          .min_h(0)
          .when(fixed, (el) =>
            el.overflow_hidden().on_scroll_wheel((e, cx) => {
              this.scroll = Math.max(0, Math.min(this.scroll - e.delta.y, maxScroll));
              // The selection follows the wheel, so the next frame doesn't scroll back to it.
              while (this.at < pickable.length - 1 && tops[rows.indexOf(pickable[this.at])] < this.scroll) this.at++;
              while (this.at > 0 && tops[rows.indexOf(pickable[this.at])] + (H[pickable[this.at].kind] ?? 32) > this.scroll + height) this.at--;
              cx.notify();
            }))
          .children(rows.map((r, i) => (visible(i) ? place(row(r), i) : null)).filter(Boolean)),
      )
      .child(
        h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
          .when(Boolean(this.busy), (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)).child(`wt switch ${this.busy}…`))
          .when(Boolean(this.error), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.blocked).child(this.error)))
          .child(div().flex_1())
          .child("↵ go · ⌘↵ new worktree · ⌃d close tab · esc"),
      );
  }
}
