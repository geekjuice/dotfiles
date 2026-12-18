// The right panel: what the agent session in the shown tab is up to. brief.py reads it.
//   Where it stands   how the last reply closed (free, from the transcript or the screen)
//   Summary           written by Haiku once you have stayed on the tab a moment: after each prompt
//                     and each reply, and at most once a minute while the session works. Until
//                     the first one, Claude Code's own latest recap, when it has one
//   Next steps        from the same Haiku answer: only what has to happen, and choices the work
//                     waits on (brief.py drops offers, ideas and the agent's own follow-ups).
//                     A click ticks one off: it fades out into the
//                     folded "checked off" list under the steps, where a click brings it back.
//                     The next answer is told to leave ticked steps out, and says which open
//                     steps the session has since got done: those are checked off for you.
//   Links             the ones Haiku kept, then the session's pull requests, issues and artifacts;
//                     × hides one for this session
// The sessions sidebar shows this block only while the shown tab has an agent that has replied.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, spaces, exec, theme, setShared } from "herdr";

const SCRIPT = "/Users/nickhwang/.config/herdr-app/mods/brief/brief.py";
// How long a tab must stay shown before Haiku is asked, so flipping through tabs costs nothing.
const DWELL = 2000;
// While the shown session works, it is read again this often, so the panel follows it.
const LIVE = 4000;
// The least time between two Haiku summaries of a session that is still working.
const GAP = 60000;
const MAX_LINKS = 8;
// Ticked steps kept per session: only the newest matter to the next summary.
const MAX_DONE = 12;
// How long a ticked step takes to fade out of the list.
const FADE = 350;
const WHO = { you: "You", agent: "Agent", other: "Other" };

// The agent in the tab the window shows: the focused one when the tab holds several.
function shown() {
  const tab = spaces().find((space) => space.active)?.tabs.find((t) => t.active);
  const here = tab ? agents().filter((a) => a.tab === tab.id) : [];
  return here.find((a) => a.focused) ?? here[0] ?? null;
}

// Changes each time the session stops or starts again.
const turn = (a) => `${a.status === "done" ? "idle" : a.status}:${a.since ?? a.seq}`;

function stored(key) {
  try { return JSON.parse(localStorage.getItem(key) ?? "{}"); }
  catch { return {}; }
}

function ago(at) {
  const mins = Math.max(0, Math.round((Date.now() - (typeof at === "number" ? at : Date.parse(at))) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}

export default class Brief extends View {
  init() {
    this.notes = {}; // terminal address -> { note, turn, at, tried, triedAt }: what brief.py last said, for which turn, and when
    this.busy = {}; // terminal address -> { started, digest }: the read in flight
    this.acted = {}; // terminal address -> the id of the session's action last passed to the pup
    this.doing = null; // what the pup was last told the shown session is busy with
    this.at = null; // the terminal shown, and since when
    this.since = 0;
    this.hidden = stored("brief.hidden"); // session id -> [urls]
    this.done = stored("brief.done"); // session id -> [{ who, text }]: the steps ticked off
    this.back = stored("brief.back"); // session id -> { key, steps }: see held()
    this.fading = {}; // step text -> true while a step just ticked fades out
    this.unfolded = localStorage.getItem("brief.unfolded") === "1"; // the checked-off list
  }

  load(agent, digest, cx) {
    const address = agent.address;
    const flight = this.busy[address];
    // A read that never came back (its task went with a reload) is given up on.
    if (flight && Date.now() - flight.started < (flight.digest ? 150000 : 20000)) return;
    this.busy[address] = { started: Date.now(), digest };
    const key = turn(agent);
    // A session that just stopped is still writing its last lines to the transcript.
    const settle = Boolean(this.notes[address]) && !digest;
    // Mid-turn the script lists no steps for the person: what they last said is still being worked on.
    const state = agent.status === "working" ? ["--working"] : [];
    const args = digest ? [SCRIPT, address, "--digest", "--done", JSON.stringify((this.done[this.notes[address].note.id] ?? []).map((s) => s.text)), ...state] : [SCRIPT, address, ...state];
    cx.spawn(async (cx) => {
      let note = null;
      if (settle) await cx.sleep(400);
      try {
        const r = await exec("python3", args, { timeout: digest ? 140000 : 15000 });
        if (r.code === 0) note = JSON.parse(r.stdout);
      } catch {}
      delete this.busy[address];
      const before = this.notes[address];
      const at = Date.now();
      const triedAt = digest ? at : before?.triedAt;
      if (note && !note.error) {
        this.notes[address] = { note, turn: key, at, tried: digest ? note.key : before?.tried, triedAt };
        // The pup (mods/pup) acts out what the shown session just did.
        if (note.act && note.act.id !== this.acted[address]) {
          this.acted[address] = note.act.id;
          if (Date.now() - note.act.at < 8000) setShared("pup.act", { kind: note.act.kind, at: note.act.at });
        }
        // A new summary of the same session: the steps it found done are checked off, once.
        if (before?.note?.id === note.id && note.digest && note.digest.key !== before.note.digest?.key) this.finish(note.id, note.digest.finished ?? []);
      }
      // A summary that could not be read is not asked for again until the session moves on.
      else this.notes[address] = { note: before?.note ?? null, turn: key, at, tried: digest ? before?.note?.key : before?.tried, triedAt };
      cx.notify();
      // render reads a working session again once LIVE has passed: wake it then.
      if (agent.status === "working") {
        await cx.sleep(LIVE);
        cx.notify();
      }
    });
  }

  hide(id, url, cx) {
    this.hidden = { ...this.hidden, [id]: [...(this.hidden[id] ?? []), url] };
    localStorage.setItem("brief.hidden", JSON.stringify(this.hidden));
    cx.notify();
  }

  unhide(id, cx) {
    const { [id]: _gone, ...rest } = this.hidden;
    this.hidden = rest;
    localStorage.setItem("brief.hidden", JSON.stringify(rest));
    cx.notify();
  }

  // Steps brought back after the summary stopped listing them. They stay open until the next summary.
  held(id, digest) {
    return this.back[id]?.key === digest.key ? this.back[id].steps : [];
  }

  keep() {
    localStorage.setItem("brief.done", JSON.stringify(this.done));
    localStorage.setItem("brief.back", JSON.stringify(this.back));
  }

  finish(id, steps) {
    const have = new Set((this.done[id] ?? []).map((one) => one.text));
    const more = steps.filter((step) => !have.has(step.text));
    if (!more.length) return;
    this.done = { ...this.done, [id]: [...(this.done[id] ?? []), ...more].slice(-MAX_DONE) };
    this.keep();
  }

  tick(id, step, cx) {
    this.done = { ...this.done, [id]: [...(this.done[id] ?? []), { who: step.who, text: step.text }].slice(-MAX_DONE) };
    this.fading[step.text] = true;
    this.keep();
    cx.notify();
    cx.spawn(async (cx) => {
      await cx.sleep(FADE);
      delete this.fading[step.text];
      cx.notify();
    });
  }

  untick(id, step, digest, cx) {
    this.done = { ...this.done, [id]: this.done[id].filter((one) => one.text !== step.text) };
    const held = this.held(id, digest);
    if (![...digest.next, ...held].some((one) => one.text === step.text)) this.back = { ...this.back, [id]: { key: digest.key, steps: [...held, step] } };
    this.keep();
    cx.notify();
  }

  fold(cx) {
    this.unfolded = !this.unfolded;
    localStorage.setItem("brief.unfolded", this.unfolded ? "1" : "");
    cx.notify();
  }

  section(t, title, aside) {
    return h_flex().mt(14).mb(4).gap(6).items_center().flex_none().text_size(10.5).text_color(t.dim)
      .child(div().font_semibold().child(title.toUpperCase()))
      .when(Boolean(aside), (el) => el.child(div().child(aside)));
  }

  link(t, id, link) {
    return h_flex().id(`brief-link-${link.url}`).pl(6).pr(2).h(24).gap(4).flex_none().items_center().rounded(6)
      .hover((s) => s.bg(t.hover)).cursor_pointer().tooltip(link.url)
      .on_click(() => { exec("open", [link.url]); })
      .child(div().flex_1().min_w(0).truncate().text_color(t.accent).child(link.label))
      .child(div().id(`brief-hide-${link.url}`).px(5).flex_none().rounded(4).text_color(t.dim)
        .hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip("Hide this link for this session")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.hide(id, link.url, cx); })
        .child("×"));
  }

  box(t, ticked) {
    return h_flex().mt(3).w(12).h(12).flex_none().items_center().justify_center().rounded(3).border(1)
      .border_color(ticked ? t.accent : t.dim).text_size(9).text_color(t.chrome)
      .when(ticked, (box) => box.bg(t.accent).child("✓"));
  }

  // An open step. Just ticked, it shows the tick while it fades out.
  step(t, id, step, fresh) {
    const fading = Boolean(this.fading[step.text]);
    return h_flex().id(`brief-step-${step.text}`).px(6).py(3).gap(8).flex_none().items_start().rounded(6)
      .opacity(fading ? 0 : 1).transition("opacity", FADE)
      .hover((s) => s.bg(t.hover)).cursor_pointer()
      .on_click((_e, cx) => { if (!fading) this.tick(id, step, cx); })
      .child(this.box(t, fading))
      .child(div().w(38).flex_none().text_size(11.5).font_medium().text_color(step.who === "you" && !fading ? t.blocked : t.dim).child(WHO[step.who] ?? step.who))
      .child(div().flex_1().min_w(0).text_color(fading ? t.dim : fresh ? t.foreground : t.muted)
        .when(fading, (el) => el.line_through()).child(step.text));
  }

  ticked(t, id, step, digest) {
    return h_flex().id(`brief-done-${step.text}`).px(6).py(2).gap(8).flex_none().items_start().rounded(6)
      .hover((s) => s.bg(t.hover)).cursor_pointer().tooltip("Bring this step back")
      .on_click((_e, cx) => this.untick(id, step, digest, cx))
      .child(this.box(t, true))
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.dim).line_through().child(step.text));
  }

  body(t, agent, have) {
    const note = have.note;
    const digest = note.digest;
    const fresh = digest && digest.key === note.key;
    const working = agent.status === "working" ? "Working. " : "";
    const writing = this.busy[agent.address]?.digest;
    const gone = new Set(this.hidden[note.id] ?? []);
    // Haiku's picks lead with its labels; the top-level links it passed over follow.
    const picked = new Set((digest?.links ?? []).map((l) => l.url));
    const links = [...(digest?.links ?? []), ...note.links.filter((l) => l.top && !picked.has(l.url))];
    const kept = links.filter((l) => !gone.has(l.url));
    const visible = kept.slice(0, MAX_LINKS);
    const hid = links.length - kept.length;
    const done = this.done[note.id] ?? [];
    const off = new Set(done.map((s) => s.text));
    const open = digest ? [...digest.next, ...this.held(note.id, digest)].filter((s) => !off.has(s.text) || this.fading[s.text]) : [];
    const state = writing ? "Writing a fresh summary…"
      : note.failed ? `Could not write a summary: ${note.failed}`
      : digest ? `${working}Summary ${fresh ? "written" : "is from"} ${ago(digest.at)}` : working.trim();
    return v_flex().id("brief-body").flex_1().min_h(0).px(14).pb(14).overflow_y_scrollbar().mode("hover")
      .when(Boolean(state), (el) => el.child(div().flex_none().text_size(11.5).text_color(note.failed && !writing ? t.blocked : t.dim).child(state)))
      .when(Boolean(note.closing), (el) => el.child(this.section(t, "Where it stands"))
        .children(note.closing.lines.map((line) => div().flex_none().mb(3).text_color(t.foreground).child(line)))
        .when(Boolean(note.closing.verdict), (inner) => inner.child(div().flex_none().text_size(11.5).text_color(t.muted).child(note.closing.verdict))))
      .when(Boolean(digest?.summary), (el) => el.child(this.section(t, "Summary"))
        .child(div().flex_none().text_color(fresh ? t.foreground : t.muted).child(digest.summary)))
      .when(!digest?.summary && Boolean(note.recap), (el) => el.child(this.section(t, "Recap", ago(note.recap.at)))
        .child(div().flex_none().text_color(t.muted).child(note.recap.text)))
      .when(Boolean(digest) && open.length + done.length > 0, (el) => el.child(this.section(t, "Next steps"))
        .children(open.map((step) => this.step(t, note.id, step, fresh)))
        .when(done.length > 0, (inner) => inner
          .child(h_flex().id("brief-done-fold").mt(2).px(6).h(22).gap(4).flex_none().items_center().rounded(6).text_size(11.5).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
            .on_click((_e, cx) => this.fold(cx))
            .child(svg(`mods/workspace-chrome/chevron-${this.unfolded ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
            .child(`${done.length} checked off`))
          .when(this.unfolded, (list) => list.children([...done].reverse().map((step) => this.ticked(t, note.id, step, digest))))))
      .when(links.length > 0, (el) => el.child(this.section(t, "Links"))
        .children(visible.map((l) => this.link(t, note.id, l)))
        .when(hid > 0, (inner) => inner.child(div().id("brief-unhide").flex_none().mt(2).pl(6).text_size(11.5).text_color(t.dim)
          .hover((s) => s.text_color(t.foreground)).cursor_pointer()
          .on_click((_e, cx) => this.unhide(note.id, cx))
          .child(`${hid} hidden. Bring ${hid === 1 ? "it" : "them"} back`))));
  }

  render(cx) {
    const t = theme();
    const agent = shown();
    // The pup (mods/pup) is busy for as long as the shown session works, with what it last did.
    const doing = agent?.status === "working" ? this.notes[agent.address]?.note?.act?.kind ?? "work" : "";
    if (doing !== this.doing) {
      this.doing = doing;
      cx.spawn(async () => setShared("pup.doing", doing));
    }
    const frame = v_flex().size_full().min_h(0).bg(t.chrome).text_size(12.5);
    if (!agent) return frame.child(div().p(14).text_color(t.dim).child("No agent in this tab."));

    if (this.at !== agent.address) {
      this.at = agent.address;
      this.since = Date.now();
      cx.spawn(async (cx) => { await cx.sleep(DWELL + 100); cx.notify(); });
    }
    const have = this.notes[agent.address];
    const note = have?.note;
    const working = agent.status === "working";
    if (!have || have.turn !== turn(agent) || (working && Date.now() - have.at >= LIVE)) this.load(agent, false, cx);
    // A summary follows each prompt and each reply. While the session works it waits out GAP.
    else if (note?.key && note.digest?.key !== note.key && have.tried !== note.key && Date.now() - this.since >= DWELL
      && (!working || Date.now() - Math.max(note.digest?.at ?? 0, have.triedAt ?? 0) >= GAP)) this.load(agent, true, cx);

    return frame
      .child(h_flex().h(36).px(14).flex_none().items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child("Session Brief")))
      .child(div().h(10).flex_none())
      .child(note ? this.body(t, agent, have) : div().px(14).text_color(t.dim).child(have ? "Nothing to read in this terminal yet." : "Reading…"));
  }
}
