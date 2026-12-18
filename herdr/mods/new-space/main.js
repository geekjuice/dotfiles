// The name box for a new space. The sidebar (mods/sessions) opens it once a folder was
// picked: the + beside "Sessions", or cmd-shift-n. The name starts as the folder's own.
// Enter opens the space in that folder, on this computer. Esc cancels.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, run, closeOverlay, theme } from "herdr";

export default class NewSpace extends View {
  init(_props, cx) {
    const value = (props()?.folder ?? "").replace(/\/+$/, "").split("/").pop();
    this.input = InputState.new({ value });
    if (value) this.input.set_selected_range({ start: 0, end: value.length });
    this.input.on("submit", () => this.submit());
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  submit() {
    const p = props();
    const name = this.input.value().trim();
    run("space.new", { ...(name ? { name } : {}), folder: p.folder, machine: "" });
    closeOverlay(p.overlay);
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    return v_flex().id("new-space").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).gap(8).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child("New space"))
        .child(div().text_size(11).text_color(t.dim).child("Enter opens · Esc cancels")))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(div().truncate().text_size(11.5).text_color(t.dim).child(`Opens in ${p.folder}`));
  }
}
