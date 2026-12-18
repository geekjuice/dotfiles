// How much of the Claude plan's weekly allowance is used, at the foot of the sidebar.
// The numbers are the ones the status line (oh-my-claudecode's HUD) already fetches and keeps in
// a file, so this reads that file and asks nobody. They move only while a Claude session is open.
// A tick on a weekly bar marks how much of the week has gone: a fill past it is ahead of pace.

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, theme } from "herdr";

const FILE = "/Users/nickhwang/.claude/plugins/oh-my-claudecode/.usage-cache-anthropic.json";
const EVERY = 60000;
const WEEK = 7 * 86400000;

function ago(ms) {
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m ago`;
  return mins < 1440 ? `${Math.round(mins / 60)}h ago` : `${Math.round(mins / 1440)}d ago`;
}

// "Wed 12:59 PM", in this computer's time zone.
function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hour = d.getHours() % 12 || 12;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${hour}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`;
}

export default class Usage extends View {
  init() {
    this.usage = null; // the file's contents, or null until read
    this.loadedAt = 0;
  }

  load(cx) {
    this.loadedAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("cat", [FILE], { timeout: 5000 });
        if (r.code === 0) this.usage = JSON.parse(r.stdout);
      } catch {}
      cx.notify();
      await cx.sleep(EVERY);
      cx.notify();
    });
  }

  // `resetsAt`: when a weekly allowance starts over, for the pace tick.
  meter(t, label, percent, note, resetsAt) {
    const shown = Math.max(0, Math.min(100, Math.round(percent)));
    const left = resetsAt ? Date.parse(resetsAt) - Date.now() : NaN;
    const pace = Number.isNaN(left) ? null : Math.max(0, Math.min(100, Math.round(100 * (1 - left / WEEK))));
    const color = shown >= 90 ? t.blocked : shown >= 75 ? t.working : t.accent;
    return h_flex().h(20).gap(8).flex_none().items_center()
      .child(div().w(44).flex_none().truncate().text_color(t.muted).child(label))
      .child(div().relative().flex_1().min_w(0).h(5).rounded(3).bg(t.border)
        .child(div().h_full().w(`${shown}%`).rounded(3).bg(color))
        .when(pace !== null, (el) => el.child(div().id(`usage-pace-${label}`).absolute().top(-2).bottom(-2).left(`${pace}%`).w(2).rounded(1)
          .bg(t.foreground).tooltip(`${pace}% of the week has gone`))))
      .child(div().w(note ? 64 : 34).flex_none().text_color(shown >= 75 ? color : t.foreground).child(note ?? `${shown}%`));
  }

  render(cx) {
    // A reload can strand the timer, so an unanswered read is asked again.
    if (Date.now() - this.loadedAt >= EVERY + 5000) this.load(cx);
    const t = theme();
    const d = this.usage?.data;
    const frame = v_flex().size_full().min_h(0).px(12).pt(7).border_t(1).border_color(t.border).text_size(11.5);
    const head = h_flex().h(20).gap(6).flex_none().items_center()
      .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child("Claude Usage"));
    if (!d) return frame.child(head).child(div().text_color(t.dim).child(this.loadedAt ? "No usage numbers on disk yet." : "Reading…"));
    const spent = d.extraUsageSpentUsd ?? 0;
    return frame
      .child(head.child(div().flex_1().min_w(0).truncate().text_color(t.dim)
        .child(`resets ${when(d.weeklyResetsAt)} · read ${ago(this.usage.timestamp)}`)))
      .when(d.fiveHourPercent != null, (el) => el.child(this.meter(t, "5 hours", d.fiveHourPercent)))
      .child(this.meter(t, "Week", d.weeklyPercent ?? 0, null, d.weeklyResetsAt))
      .children((d.scopedWeeklyBuckets ?? []).map((bucket) => this.meter(t, bucket.label, bucket.percent ?? 0, null, bucket.resetsAt)))
      .when(spent > 0 && d.extraUsageLimitUsd > 0, (el) => el.child(this.meter(t, "Extra", (spent / d.extraUsageLimitUsd) * 100, `$${spent.toFixed(0)} of $${d.extraUsageLimitUsd}`)));
  }
}
