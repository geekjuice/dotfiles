// A todo list for the whole window, in the left sidebar under Sessions: things the person
// means to do, each with the session it is about when it has one. The list is one file,
// ~/.config/herdr-todo/todo.json, so the `todo` command (~/.dotfiles/bin/todo) adds to it
// from any terminal, and links what it adds to the terminal it ran in.
// The layout shows two copies: `part: "head"` is the fold bar, with what is left and a +,
// and `part: "list"` the list. `part: "box"` is the popup that takes a todo's text. The +
// opens it about no session. The sidebar (mods/sessions) opens it about a session:
// cmd-alt-t for the shown one, and "Add todo" in a session's menu.
// A row: the box marks it done, a click goes to its session, a double-click edits its
// text, and the x under the pointer deletes it. Done ones sit at the end until "Clear".
// Reminders: a day or an hour in a todo's words is when it is due (when.js). The row says
// when. Once that comes the head's copy posts one note with the attention sound, the row turns
// red at the top of the list, and the Dock icon counts the late ones until they are done.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { home, readTextFile, writeTextFile, watchFolder, exec, run, theme, props, layout, panes, shared, setShared, openOverlay, closeOverlay, notify, playSound, setBadge } from "herdr";
import { when, short } from "./when.js";

const LIST = "todo-list";
// The list block is sized to its rows, up to this many px. A longer list scrolls.
const TALLEST = 260;
// A letter of a todo is about this wide, px, and this much of the sidebar's width is not text.
const LETTER = 6.5;
const BESIDE = 86;
// How often the head's copy looks at the clock for a todo that has come due, ms.
const TICK = 20000;
const folder = () => `${home()}/.config/herdr-todo`;
const file = () => `${folder()}/todo.json`;

function find(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const hit = find(child, id);
    if (hit) return hit;
  }
  return null;
}

// Claude puts a status glyph before the session's name in its terminal title.
const norm = (title) => (title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function age(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins / 1440)}d`;
}

// The file's todos: [] when there is no file yet, null when it does not hold a list.
function parse(text) {
  if (text === null) return [];
  try {
    const items = JSON.parse(text);
    return Array.isArray(items) ? items : null;
  } catch {
    return null;
  }
}

// The folder watch answers one copy of the mod, and a write is known to the copy that made
// it. That copy counts shared "todo.changed" up, and every copy reads the file again when the
// count is not the one it last saw.
function tell() {
  const count = (shared("todo.changed") ?? 0) + 1;
  setShared("todo.changed", count);
  return count;
}

// What each open terminal's session is called, as the sidebar says it.
function live() {
  const names = shared("sessions.names") ?? {};
  return new Map(panes().filter((p) => p.terminal).map((p) => [p.terminal,
    { session: names[p.terminal]?.name ?? (norm(p.title) || "Terminal"), space: names[p.terminal]?.space ?? null }]));
}

// Not done, and past its time.
const late = (item, now) => !item.done && Boolean(item.due) && item.due <= now;

// A todo with its text changed. Its time is read again, from now, only when the new words name
// another one: a typo fixed in last week's "tomorrow" does not move it.
function retext(item, text, now) {
  const from = item.added ?? now;
  if (when(text, from) === when(item.text, from)) return { ...item, text };
  const { reminded, ...rest } = item;
  return { ...rest, text, due: when(text, now) };
}

// The popup that takes a todo's text. `link`: the session it is about, or null.
const popup = (more) => ({ mod: "todo", kind: "popup", width: 460, height: 150, props: { part: "box", link: null, ...more } });

export default class Todo extends View {
  init(_props, cx) {
    this.items = [];
    this.loaded = false;
    this.loadedAt = Date.now();
    this.broken = false; // the file is there and is not a list: it is said so, and never written over
    this.failed = false; // the box's write did not go through
    this.over = null; // the row under the pointer
    this.sized = 0; // the height last asked for the list block
    this.tending = false;
    this.badged = undefined; // the count last put on the Dock icon
    this.told = undefined; // the "todo.changed" count this copy last drew for; undefined before its first draw
    const p = props() ?? {};
    this.part = p.part;
    // A todo comes due by the clock alone: nothing is written, and behind another app nothing is drawn.
    if (p.part === "head") cx.spawn(async (cx) => { for (;;) { await cx.sleep(TICK); this.tend(cx); } });
    if (p.part !== "box") return this.watch(cx);
    this.input = InputState.new({ value: p.value ?? "" });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  // Reads the list now, and again each time something in its folder changes.
  watch(cx) {
    cx.spawn(async (cx) => {
      await exec("mkdir", ["-p", folder()]);
      for (;;) {
        await this.load();
        // Here too, not only on a draw: the window does not draw while it is behind another app.
        if (this.part === "head") this.tend(cx);
        cx.notify();
        let changed = [];
        try { changed = await watchFolder(folder()); } catch {}
        // No paths: the watch was let go, not answered. Wait before asking for another.
        if (changed.length) this.told = tell();
        else await cx.sleep(5000);
      }
    });
  }

  async load() {
    const items = parse(await readTextFile(file()));
    this.broken = items === null;
    if (items) this.items = items;
    this.loaded = true;
    this.loadedAt = Date.now();
  }

  // Every change reads the file first: the todo command, or another copy of this mod, may
  // have written since. A write that finds the file changed again is made once more.
  async change(edit) {
    for (let tries = 0; tries < 2; tries += 1) {
      const text = await readTextFile(file());
      const items = parse(text);
      this.broken = items === null;
      if (!items) return false;
      const next = edit(items);
      try {
        await writeTextFile(file(), `${JSON.stringify(next, null, 2)}\n`, text);
        this.items = next;
        this.told = tell();
        return true;
      } catch {}
    }
    return false;
  }

  // A press on one of a row's controls: it does not also go to the row's session.
  press(cx, edit) {
    cx.stop_propagation();
    cx.spawn(async (cx) => {
      await this.change(edit);
      cx.notify();
    });
  }

  // Enter in the box. It closes once the file is written: closing first would drop the write.
  submit(cx) {
    const p = props();
    const text = this.input.value().trim();
    if (!text) return closeOverlay(p.overlay);
    cx.spawn(async (cx) => {
      const now = Date.now();
      const saved = await this.change((items) => (p.edit
        ? items.map((item) => (item.id === p.edit ? retext(item, text, now) : item))
        : [...items, { id: Math.random().toString(36).slice(2, 10), text, added: now, done: null, due: when(text, now), ...(p.link ?? {}) }]));
      this.failed = !saved;
      if (saved) closeOverlay(p.overlay);
      else cx.notify();
    });
  }

  // Upkeep, in one write, by the head's copy alone: it always shows, and the list's copy does
  // not start until the strip is first unfolded. A todo from the `todo` command knows its
  // terminal and nothing else: it is given its session's name while that is open, to keep once
  // it closes. A new todo's time is read from its words. And one that comes due is said, once.
  tend(cx) {
    if (!this.loaded) return;
    const now = Date.now();
    const open = live();
    const count = this.items.filter((item) => late(item, now)).length;
    if (count !== this.badged) {
      this.badged = count;
      setBadge(count ? String(count) : null);
    }
    const nameless = (item) => item.terminal && !item.session && open.has(item.terminal);
    const owed = (item) => nameless(item) || item.due === undefined || (late(item, now) && !item.reminded);
    if (this.tending || this.broken || !this.items.some(owed)) return;
    this.tending = true;
    cx.spawn(async (cx) => {
      let rang = [];
      const saved = await this.change((items) => {
        const read = items.map((item) => ({ ...item, ...(nameless(item) ? open.get(item.terminal) : null),
          ...(item.due === undefined ? { due: when(item.text, item.added ?? now) } : null) }));
        rang = read.filter((item) => late(item, now) && !item.reminded);
        return read.map((item) => (rang.includes(item) ? { ...item, reminded: now } : item));
      });
      this.tending = false;
      // The file says it was said before the note goes up, so a note is never posted twice.
      if (saved && rang.length) this.say(rang, open);
      cx.notify();
    });
  }

  // One note for what came due, with the attention sound. A click on it goes to the first
  // one's session while that is open.
  say(rang, open) {
    const [first] = rang;
    const session = open.get(first.terminal)?.session ?? first.session;
    notify({
      title: rang.length > 1 ? `${rang.length} todos are due` : String(first.text),
      body: rang.length > 1 ? rang.map((item) => item.text).join(" · ") : ["Todo due", session].filter(Boolean).join(" · "),
      level: "warning",
      ...(open.has(first.terminal) ? { action: { name: "pane.focus", args: { terminal: first.terminal } } } : null),
    });
    playSound("blocked");
  }

  // Sizes the list block to its rows, so a short list takes little of the sidebar.
  fit(cx, ordered, done) {
    const across = Math.max(12, ((find(layout(), "sidebar")?.size?.px ?? 268) - BESIDE) / LETTER);
    let tall = 8 + (done ? 26 : 0) + (ordered.length ? 0 : 44);
    for (const item of ordered) tall += 9 + 18 * Math.min(6, Math.ceil(String(item.text).length / across) || 1) + (item.terminal || (item.due && !item.done) ? 17 : 0);
    const want = Math.min(TALLEST, tall);
    if (!this.loaded || want === this.sized) return;
    this.sized = want;
    cx.spawn(async () => { run("layout.resize", { id: LIST, px: want }); });
  }

  head(t) {
    const open = !find(layout(), LIST)?.hidden;
    const left = this.items.filter((item) => !item.done).length;
    return h_flex().id("todo-head").size_full().pl(12).pr(8).gap(6).items_center().border_t(1).border_color(t.border)
      .text_color(t.foreground).hover((s) => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run(open ? "layout.hide" : "layout.show", { id: LIST }))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none().text_color(t.dim))
      .child(div().flex_none().text_size(12.5).font_semibold().child("Todo"))
      .child(div().flex_1().text_size(11.5).text_color(t.dim).child(this.loaded ? String(left) : ""))
      .child(h_flex().id("todo-add").size(20).flex_none().items_center().justify_center().rounded(5).text_color(t.dim)
        .hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip("Add a todo. cmd-option-t adds one about the shown session")
        .on_click((_e, cx) => { cx.stop_propagation(); openOverlay(popup({})); })
        .child(svg("mods/workspace-chrome/plus.svg").size(13)));
  }

  // `name`: what the session it is about is called, while that session is open.
  row(t, item, name) {
    const done = Boolean(item.done);
    const now = Date.now();
    const timed = !done && Boolean(item.due);
    const overdue = late(item, now);
    const control = (id, tip) => h_flex().id(id).flex_none().items_center().justify_center().cursor_pointer().tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
    return h_flex().id(`todo-${item.id}`).px(8).py(4).gap(7).flex_none().items_start().rounded(7).hover((s) => s.bg(t.hover))
      .when(Boolean(name), (el) => el.cursor_pointer().tooltip("Go to the session it is about. Double-click edits"))
      .on_hover((hovered, cx) => {
        const over = hovered ? item.id : this.over === item.id ? null : this.over;
        if (over === this.over) return;
        this.over = over;
        cx.notify();
      })
      .on_mouse_down("left", (e) => {
        if (e.click_count === 2) openOverlay(popup({ edit: item.id, value: item.text,
          link: item.terminal ? { terminal: item.terminal, session: item.session ?? name ?? null, space: item.space ?? null } : null }));
      })
      .on_click(() => { if (name) run("pane.focus", { terminal: item.terminal }); })
      .child(control(`todo-check-${item.id}`, done ? "Not done after all" : "Done").mt(2).size(14).rounded(4).border_1().border_color(done ? t.dim : t.muted)
        .on_click((_e, cx) => this.press(cx, (items) => items.map((i) => (i.id === item.id ? { ...i, done: i.done ? null : Date.now() } : i))))
        .when(done, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(10).text_color(t.dim))))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_color(done ? t.dim : t.foreground).when(done, (el) => el.line_through()).child(String(item.text)))
        .when(timed || Boolean(item.terminal), (el) => el.child(h_flex().gap(6).text_size(11.5)
          .when(timed, (el) => el.child(div().flex_none().text_color(overdue ? t.blocked : t.muted).child(`${overdue ? "due " : ""}${short(item.due, now)}`)))
          .when(Boolean(item.terminal), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(name ? t.accent : t.dim)
            .child(name ? `↳ ${name}` : `${item.session ?? "A session"} · not open`))))))
      .child(this.over === item.id
        ? control(`todo-x-${item.id}`, "Delete").size(18).rounded(5).text_color(t.muted).hover((s) => s.bg(t.selected).text_color(t.foreground))
          .on_click((_e, cx) => this.press(cx, (items) => items.filter((i) => i.id !== item.id)))
          .child(svg("mods/workspace-chrome/x.svg").size(11))
        : div().flex_none().text_size(11).text_color(t.dim).child(item.added ? age(Date.now() - item.added) : ""));
  }

  list(t, cx) {
    const open = live();
    const now = Date.now();
    // The late ones first, the longest late on top. Then the rest of what is left, then the done.
    const ordered = [...this.items.filter((item) => late(item, now)).sort((a, b) => a.due - b.due),
      ...this.items.filter((item) => !item.done && !late(item, now)), ...this.items.filter((item) => item.done)];
    const done = this.items.filter((item) => item.done).length;
    this.fit(cx, ordered, done);
    const note = (text) => div().px(8).py(6).text_color(t.dim).child(text);
    return v_flex().id("todo-rows").size_full().min_h(0).px(6).pb(6).gap(1).overflow_y_scrollbar().mode("hover").text_size(12.5)
      .children(ordered.map((item) => this.row(t, item, open.get(item.terminal)?.session)))
      .when(done > 0, (el) => el.child(h_flex().flex_none().px(2).pt(3).child(div().id("todo-clear").px(6).py(2).rounded(5).text_size(11.5).text_color(t.dim)
        .cursor_pointer().hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip("Delete the done ones")
        .on_click((_e, cx) => this.press(cx, (items) => items.filter((i) => !i.done)))
        .child(`Clear ${done} done`))))
      .when(this.broken, (el) => el.child(note("todo.json could not be read as a list. Fix it by hand: nothing is written until then.")))
      .when(!this.broken && this.loaded && ordered.length === 0, (el) => el.child(note("Nothing to do. The + adds one. So does `todo <words>` in a terminal.")));
  }

  box(t, p) {
    const about = p.link ? `About ${p.link.session ?? "a session"}${p.link.space ? ` · ${p.link.space}` : ""}` : "Not about a session";
    const trouble = this.broken ? "todo.json could not be read as a list. Fix it by hand, then press Enter again."
      : this.failed ? "That did not save. Press Enter to try again." : null;
    return v_flex().id("todo-box").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).gap(8).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child(p.edit ? "Edit todo" : "New todo"))
        .child(div().text_size(11).text_color(t.dim).child(`Enter ${p.edit ? "saves" : "adds"} · Esc cancels`)))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(div().truncate().text_size(11.5).text_color(trouble ? t.blocked : t.dim).child(trouble ?? about));
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    if (p.part === "box") return this.box(t, p);
    // Another copy says the list changed. And a reload can strand the watch, so what is
    // shown is read again once it is a minute old.
    const told = shared("todo.changed") ?? null;
    if ((this.told !== undefined && told !== this.told) || Date.now() - this.loadedAt > (this.loaded ? 60000 : 5000)) {
      this.loadedAt = Date.now();
      cx.spawn(async (cx) => { await this.load(); cx.notify(); });
    }
    this.told = told;
    if (p.part !== "head") return this.list(t, cx);
    this.tend(cx);
    return this.head(t);
  }
}
