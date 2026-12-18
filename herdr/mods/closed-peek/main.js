// A look at a closed session that does not bring it back. A click on a row of the sidebar's
// Closed list (mods/sessions) opens this box, and so does Peek in the row's menu. brief.py reads
// what there is to show off the session's transcript (what it was last asked, how its last reply
// ended, its links) and the last summary kept of it: nothing starts, and Haiku is not asked. Reopen and Remove tell the sidebar, which knows whose box
// this is. Esc closes it.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, exec, run, closeOverlay, theme } from "herdr";

const SCRIPT = "/Users/nickhwang/.config/herdr-app/mods/brief/brief.py";
const MAX_LINKS = 8;

export default class ClosedPeek extends View {
  init(_props, cx) {
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.note = undefined; // what brief.py said: undefined while it reads, null when it could not be read
    cx.spawn(async (cx) => {
      let note = null;
      try {
        const r = await exec("python3", [SCRIPT, "--closed", props().id], { timeout: 15000 });
        if (r.code === 0) note = JSON.parse(r.stdout);
      } catch {}
      this.note = note;
      cx.notify();
    });
  }

  section(t, title, aside) {
    return h_flex().flex_none().mt(14).mb(4).gap(6).text_size(10.5).text_color(t.dim)
      .child(div().font_semibold().child(title.toUpperCase()))
      .when(Boolean(aside), (el) => el.child(div().child(aside)));
  }

  body(t) {
    const note = this.note;
    if (note === undefined || note === null) return div().flex_1().mt(14).text_color(t.dim).child(note === null ? "Could not read this session." : "Reading…");
    const digest = note.digest;
    const summary = digest?.summary ?? null;
    // A summary kept before the session's last turn says so, and gives way to a recap written since.
    const old = summary !== null && digest.key !== note.key;
    const recap = note.recap && (summary === null || (old && Date.parse(note.recap.at) > digest.at)) ? note.recap.text : null;
    // The summary's picks lead with its labels; the session's other pull requests, issues and artifacts follow.
    const picked = new Set((digest?.links ?? []).map((l) => l.url));
    const links = [...(digest?.links ?? []), ...note.links.filter((l) => l.top && !picked.has(l.url))].slice(0, MAX_LINKS);
    if (!note.closing && summary === null && recap === null && !note.asked && !links.length) return div().flex_1().mt(14).text_color(t.dim).child("Nothing to show for this session.");
    return v_flex().id("closed-peek-body").flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
      .when(recap !== null, (el) => el.child(this.section(t, "Recap")).child(div().flex_none().child(recap)))
      .when(recap === null && summary !== null, (el) => el.child(this.section(t, "Summary", old ? "from before its last turn" : null)).child(div().flex_none().child(summary)))
      .when(Boolean(note.asked), (el) => el.child(this.section(t, "Last asked")).child(div().flex_none().text_color(t.muted).child(note.asked)))
      .when(Boolean(note.closing), (el) => el.child(this.section(t, "Where it stood"))
        .children(note.closing.lines.map((line) => div().flex_none().mb(3).child(line)))
        .when(Boolean(note.closing.verdict), (inner) => inner.child(div().flex_none().text_size(11.5).text_color(t.muted).child(note.closing.verdict))))
      .when(links.length > 0, (el) => el.child(this.section(t, "Links"))
        .children(links.map((link, i) => h_flex().id(`closed-peek-link-${i}`).px(6).h(24).flex_none().items_center().rounded(6)
          .hover((s) => s.bg(t.hover)).cursor_pointer().tooltip(link.url)
          .on_click(() => { exec("open", [link.url]); })
          .child(div().flex_1().min_w(0).truncate().text_color(t.accent).child(link.label)))));
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const button = (id, label, command) => h_flex().id(id).h(28).px(12).flex_none().items_center().rounded(7).border_1().border_color(t.border)
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_click(() => {
        closeOverlay(p.overlay);
        run(command, {});
      })
      .child(label);
    return v_flex().id("closed-peek").track_focus(this.focus)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .size_full().min_h(0).p(16).bg(t.popover).text_size(12.5).text_color(t.foreground)
      .child(h_flex().flex_none().gap(8).items_center()
        // `herdr-app check` draws the box with no props.
        .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(p.title ?? "Closed session"))
        .child(div().flex_none().text_size(11).text_color(t.dim).child("Esc closes")))
      .child(div().flex_none().mt(2).truncate().text_size(11.5).text_color(t.dim).child([p.space, p.folder, p.age && `closed ${p.age} ago`].filter(Boolean).join(" · ")))
      .child(this.body(t))
      .child(h_flex().flex_none().pt(12).gap(8).justify_end()
        .child(button("closed-peek-remove", "Remove", "sessions.closed-remove"))
        .child(button("closed-peek-reopen", "Reopen", "sessions.closed-reopen")));
  }
}
