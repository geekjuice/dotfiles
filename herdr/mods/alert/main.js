// How notifications look (the shipped toast, with one change). Anything can
// post one with notify({ title, body, level, icon, action }). Click to run
// its action (e.g. go to the agent) and dismiss it.
// The change: Herdr's own notes about an agent read "Claude Code finished"
// over "Space / tab", and a tab nobody named is only its number there. The
// sessions sidebar publishes the name it lists each agent under (shared
// "sessions.names"). The note leads with that name, and what happened goes
// under it: "Fix login redirect" over "Claude Code finished · Work".
// The sidebar also reads how the session closed. When the ball is with the
// person, their line goes under the name ("say go to merge"). When a finish
// leaves it with someone else there is nothing to look at, so the note closes
// itself. That reading lands a moment after the note opens.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, theme, shared } from "herdr";

const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };

export default class Toast extends View {
  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const who = p.action?.name === "agent.focus" ? shared("sessions.names")?.[p.action.args?.terminal] : null;
    // A session the sidebar knows only by its program has no better name than Herdr's.
    const named = Boolean(who?.name) && who.name !== who.program;
    const title = named ? who.name : p.title ?? "";
    if (who?.ball === "other" && /finished$/.test(p.title ?? "")) {
      cx.spawn(async () => { closeOverlay(p.overlay); });
      return div();
    }
    const body = who?.ball === "you" && who.ask ? who.ask : named ? [p.title, who.space].filter(Boolean).join(" · ") : p.body;
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : null;
    const text = (value) => p.fitHeight
      ? div().child(value)
      : div().truncate().child(typeof value === "string" ? value.split("\n", 1)[0] : value);
    return h_flex()
      .id("toast")
      .when(p.fitHeight, (el) => el.w_full().min_h(70).flex_none().py(12))
      .when(!p.fitHeight, (el) => el.size_full())
      .px(18)
      .gap(12)
      .items_center()
      .bg(t.popover)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      .child(p.icon ? image(p.icon).w(18).h(18).flex_none() : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"]))
      .child(
        v_flex()
          .flex_1()
          .overflow_hidden()
          .child(text(login ? `${login[1]} needs a login: run` : title).font_semibold().text_size(13).text_color(t.foreground))
          .when(!login && Boolean(body), (el) => el.child(text(body).text_size(12).text_color(t.muted)))
          .when(Boolean(login), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command))
            .child(div().id("toast-login-copy").flex_none().px(6).py(3).rounded(4).bg(t.raised)
              .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); })
              .child(this.copied ? "Copied" : "Copy")))),
      );
  }
}
