// The box for a new review. The + on the sidebar's Reviews (mods/sessions) opens it.
// Enter hands the pull request typed here to the sidebar, as shared "sessions.review-new"
// ({ ask, at }), and the sidebar starts the review. Esc cancels.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, setShared, closeOverlay, theme } from "herdr";

export default class ReviewNew extends View {
  init(_props, cx) {
    this.input = InputState.new({ placeholder: "Pull request number or link" });
    this.input.on("submit", () => this.submit());
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  submit() {
    const ask = this.input.value().trim();
    if (!ask) return;
    setShared("sessions.review-new", { ask, at: Date.now() });
    closeOverlay(props().overlay);
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    return v_flex().id("review-new").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).gap(8).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child("Review a pull request"))
        .child(div().text_size(11).text_color(t.dim).child("Enter starts · Esc cancels")))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(div().truncate().text_size(11.5).text_color(t.dim).child(p.where ? `Starts in ${p.where}, in the background` : "Starts in the background"));
  }
}
