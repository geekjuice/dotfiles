// The Claude artifacts named in Claude Code's transcripts, newest first (scan.py finds them).
// Click one to go to the session it came from, when that is open here, and open it in the
// browser (Herdr has no web view, so the page cannot show in a split). The line under it
// names the session: click that to go there without opening anything.
// The layout shows two copies: `part: "head"` is the fold bar, `part: "list"` the list.
// The Go picker (mods/go) lists them too, from shared "artifacts.list".

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, panes, exec, run, theme, props, layout, setShared } from "herdr";

const SCAN = "/Users/nickhwang/.config/herdr-app/mods/artifacts/scan.py";
const LIST = "artifacts-list";
const EVERY = 60000;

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
const norm = (title) => title.replace(/^[^\p{L}\p{N}]+/u, "").trim();

function ago(iso) {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins / 1440)}d`;
}

export default class Artifacts extends View {
  init() {
    this.items = [];
    this.loaded = false;
    this.loadedAt = 0;
  }

  load(cx, fresh) {
    this.loadedAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", fresh ? [SCAN, "--fresh"] : [SCAN], { timeout: 60000 });
        if (r.code === 0) this.items = JSON.parse(r.stdout);
      } catch {}
      this.loaded = true;
      cx.notify();
      await cx.sleep(EVERY);
      cx.notify();
    });
  }

  head(t, cx) {
    const open = !find(layout(), LIST)?.hidden;
    return h_flex().id("artifacts-head").size_full().pl(12).pr(8).gap(6).items_center().border_t(1).border_color(t.border)
      .text_color(t.foreground).hover((s) => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run(open ? "layout.hide" : "layout.show", { id: LIST }))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none().text_color(t.dim))
      .child(div().flex_none().text_size(12.5).font_semibold().child("Artifacts"))
      .child(div().flex_1().text_size(11.5).text_color(t.dim).child(this.loaded ? String(this.items.length) : ""))
      .child(div().id("artifacts-rescan").px(5).flex_none().rounded(5).text_size(12).text_color(t.dim)
        .hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip("Look through the transcripts again")
        .on_click((_e, cx) => { cx.stop_propagation(); this.load(cx, true); })
        .child("↻"));
  }

  row(t, a, pane) {
    return v_flex().id(`artifact-${a.slug}`).px(8).py(4).gap(1).flex_none().rounded(7)
      .hover((s) => s.bg(t.hover)).cursor_pointer()
      .tooltip(pane ? "Go to its session and open it in the browser" : "Open it in the browser. Its session is not open here")
      .on_click(() => {
        if (pane) run("pane.focus", { pane });
        exec("open", [a.url]);
      })
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(a.title))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(a.updated))))
      .when(Boolean(a.session), (el) => el.child(div().id(`artifact-from-${a.slug}`).truncate().text_size(11.5)
        .text_color(pane ? t.accent : t.dim)
        .when(Boolean(pane), (from) => from.tooltip("Go to this session only"))
        .on_click((_e, cx) => { cx.stop_propagation(); if (pane) run("pane.focus", { pane }); })
        .child(pane ? `↳ ${a.session}` : `${a.session} · not open`)));
  }

  list(t, live) {
    return v_flex().id("artifacts-rows").size_full().min_h(0).px(6).pb(6).gap(1).overflow_y_scrollbar().mode("hover").text_size(12.5)
      .children(this.items.map((a) => this.row(t, a, live.get(a.session))))
      .when(this.items.length === 0, (el) => el.child(div().px(8).py(6).text_color(t.dim).child(this.loaded ? "No artifacts found" : "Looking…")));
  }

  render(cx) {
    // A reload can strand the first scan, so an unanswered one is asked again after five seconds.
    if (Date.now() - this.loadedAt >= (this.loaded ? EVERY : 5000)) this.load(cx, false);
    const t = theme();
    // The pane each open session is in, by the name in its title.
    const live = new Map();
    for (const p of panes()) if (p.title) live.set(norm(p.title), p.pane);
    for (const a of agents()) if (a.title) live.set(norm(a.title), a.pane);
    const listing = JSON.stringify(this.items.map((a) => ({ title: a.title, url: a.url, session: a.session ?? null, pane: live.get(a.session) ?? null })));
    if (this.loaded && listing !== this.listed) {
      this.listed = listing;
      cx.spawn(async () => { setShared("artifacts.list", JSON.parse(listing)); });
    }
    return props()?.part === "head" ? this.head(t, cx) : this.list(t, live);
  }
}
