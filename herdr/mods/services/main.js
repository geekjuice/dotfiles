// A strip of named terminals for the things you keep running by hand (servers, tunnels), out
// of the sessions list. Each is a plain shell in a herdr-core terminal with no tab, labelled
// service=1. Nothing is run for you.
//   green dot  open: click to look at it; × closes it, which stops whatever runs in it
//   :3000      something under its shell listens on that port (":3000 +1": and on one more)
//   grey dot   open, and nothing listens: the server is not up
//   ring       a preset from services.js that is not open: click opens a shell in its folder
// "+" opens a new one in the focused pane's folder, under the name you type.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { terminals, panes, focused, hc, run, exec, window, theme, props, notify, openOverlay, closeOverlay, nextCommand, shared, setShared } from "herdr";
import { SERVICES } from "./services.js";
import { listening } from "./ports.js";

// Opens a shell terminal and resolves to its address.
async function start({ name, cwd }) {
  const r = await hc(["run", "--bg", "--no-parent", "--name", name, "--label", "service=1", "--cwd", cwd, "--", "zsh", "-i"]);
  if (r.code !== 0) throw new Error(r.stderr || r.stdout || "hc run failed");
  return JSON.parse(r.stdout).address;
}

// Which popup shows which service terminal: { address: overlay id }, shared by every copy of this mod.
const POPUPS = "services.popups";
// The strip's order after a drag: terminal names, left to right. Names not listed keep their place at the end.
const ORDER = "services.order";
// How far a press may travel, px, before the entry shows as being dragged.
const SLOP = 4;
// How often the open services' ports are looked up, ms. One ps and one lsof each time.
const SCAN = 20000;

// The names you gave: { terminal name: title }. A terminal's own name can only be a-z 0-9 - _,
// so "Git" is kept here and shown in its place.
const TITLES = "services.titles";
const titleFor = (name) => (shared(TITLES) ?? {})[name] ?? SERVICES.find((svc) => svc.name === name)?.title ?? name.replace(/-/g, " ");

// Shows a service's terminal in a popup of our own. Herdr's peek cannot be closed from a mod, and
// Esc has to close this one (see `escape`).
function show(address) {
  const open = new Set(terminals().filter((x) => x.state === "live").map((x) => x.address));
  const rest = Object.fromEntries(Object.entries(shared(POPUPS) ?? {}).filter(([a]) => a !== address && open.has(a)));
  const id = openOverlay({ kind: "dialog", width: 0.8, height: 0.8, layout: { type: "column", children: [
    { type: "block", size: { px: 30 }, content: { mod: "services", props: { bar: address } } },
    { type: "block", content: { terminal: address } },
  ] } });
  setShared(POPUPS, { ...rest, [address]: id });
}

function hide(address, id) {
  setShared(POPUPS, Object.fromEntries(Object.entries(shared(POPUPS) ?? {}).filter(([a]) => a !== address)));
  closeOverlay(id);
}

const failed = (e) => notify({ title: "Could not open the terminal", body: String(e?.message ?? e).slice(0, 200), level: "error" });

export default class Services extends View {
  init(_props, cx) {
    this.starting = new Set();
    this.closing = null; // the terminal whose × was clicked once and waits for the second click
    this.listed = ""; // what was last published for the search
    this.drag = null; // { name, x, y, strayed }: the entry that was pressed, where, and whether the pointer has left it
    this.drop = null; // { name, after }: the entry a drop would land beside
    this.moving = false; // the press has travelled far enough to show as a drag
    this.beat = 0; // when the key loop last ran
    this.turn = 0; // which key loop is the current one
    this.pending = null; // the one outstanding nextCommand(), handed to a restarted loop
    this.ports = null; // terminal name -> the ports listened on under it; null until first looked up
    this.pids = {}; // terminal address -> its shell's pid
    this.scanned = 0; // when the ports were last looked up
    if (!props()?.form) return;
    const value = props().value ?? "";
    this.input = InputState.new({ value });
    if (value) this.input.set_selected_range({ start: 0, end: value.length });
    this.input.on("submit", () => this.submit());
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  open(svc, cx) {
    if (this.starting.has(svc.name)) return;
    this.starting.add(svc.name);
    cx.spawn(async (cx) => {
      try {
        show(await start(svc));
      } catch (e) {
        failed(e);
      }
      this.starting.delete(svc.name);
      cx.notify();
    });
  }

  // Looks up which ports the open services listen on, then wakes render when the next look is due.
  scan(open, cx) {
    this.scanned = Date.now();
    cx.spawn(async (cx) => {
      try {
        for (const term of open) {
          this.pids[term.address] ??= term.pid ?? JSON.parse((await hc(["get", term.address, "--json"])).stdout).pid;
        }
        const r = await exec("/bin/sh", ["-c", "ps -axo pid=,ppid=; echo ---; lsof -nP -iTCP -sTCP:LISTEN -Fpn 2>/dev/null"], { timeout: 15000 });
        const [ps, lsof] = (r.stdout ?? "").split("\n---\n");
        const found = listening(ps ?? "", lsof ?? "", open.map((term) => this.pids[term.address]));
        this.ports = Object.fromEntries(open.map((term) => [term.name, found[this.pids[term.address]] ?? []]));
      } catch {}
      cx.notify();
      await cx.sleep(SCAN);
      cx.notify();
    });
  }

  // Two clicks within three seconds, so a stray one does not stop a server.
  close(term, cx) {
    if (this.closing === term.address) {
      this.closing = null;
      run("terminal.kill", { terminal: term.address });
      return;
    }
    this.closing = term.address;
    cx.notify();
    cx.spawn(async (cx) => {
      await cx.sleep(3000);
      if (this.closing !== term.address) return;
      this.closing = null;
      cx.notify();
    });
  }

  // keys.json sends every Esc pressed in this layout here ("escape": "services.escape"). The loop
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
        if (command.startsWith("show-")) this.reveal(command.slice(5));
        else this.escape();
      }
    });
  }

  // The search (mods/go) asks for a service by its terminal name: `services.show-<name>`.
  reveal(name) {
    const term = terminals().find((x) => x.state === "live" && x.name === name);
    const preset = SERVICES.find((svc) => svc.name === name);
    if (term) show(term.address);
    else if (preset) start(preset).then(show).catch(failed);
  }

  // Esc closes the service popup that has the keyboard. Anywhere else the program gets its Esc.
  escape() {
    const at = focused();
    const id = at?.terminal != null && at.pane == null ? (shared(POPUPS) ?? {})[at.terminal] : null;
    if (id == null) run("terminal.send_key", { keys: "escape" });
    else hide(at.terminal, id);
  }

  bar(t) {
    const { bar: address, overlay } = props();
    const name = terminals().find((x) => x.address === address)?.name ?? address;
    const button = (id, text, tip, action) => div().id(id).px(7).py(2).flex_none().rounded(5).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(tip).on_click(action).child(text);
    return h_flex().size_full().px(12).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border).text_size(12)
      .child(div().flex_none().font_semibold().text_color(t.foreground).child(titleFor(name)))
      .child(div().flex_1().truncate().text_size(11).text_color(t.dim).child("Esc hides this. The terminal keeps running."))
      .child(button("service-keep", "↗ keep as tab", "Give this terminal a tab of its own", () => { hide(address, overlay); run("terminal.keep", { terminal: address }); }))
      .child(button("service-hide", "✕", "Hide (Esc). The terminal keeps running", () => hide(address, overlay)));
  }

  // The form's Enter: rename a service, or open a shell under the typed name and show it.
  submit() {
    const p = props();
    const typed = this.input.value().trim();
    const titles = shared(TITLES) ?? {};
    if (p.rename) {
      if (typed) setShared(TITLES, { ...titles, [p.rename]: typed });
      closeOverlay(p.overlay);
      return;
    }
    const taken = new Set([...SERVICES.map((svc) => svc.name), ...terminals().filter((x) => x.state === "live").map((x) => x.name)]);
    const base = typed.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "shell";
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
    const kept = Object.fromEntries(Object.entries(titles).filter(([known]) => taken.has(known)));
    setShared(TITLES, typed ? { ...kept, [name]: typed } : kept);
    start({ name, cwd: p.cwd })
      .then((address) => { closeOverlay(p.overlay); show(address); })
      .catch((e) => { closeOverlay(p.overlay); failed(e); });
  }

  // Where a drop lands with the pointer on `name`: before it or after it. True when that changed.
  aim(e, name) {
    if (this.drag === null) return false;
    if (name !== this.drag.name) this.drag.strayed = true;
    const after = (e.local_position?.x ?? 0) > (e.bounds?.width ?? 0) / 2;
    const moving = this.moving || Math.hypot(e.position.x - this.drag.x, e.position.y - this.drag.y) > SLOP;
    if (moving === this.moving && this.drop?.name === name && this.drop.after === after) return false;
    this.moving = moving;
    this.drop = { name, after };
    return true;
  }

  // Ends a drag. True when the pointer never left the entry it pressed: a click, not a drop.
  // `here` is the entry released on; without one the drop goes beside the entry last pointed at.
  release(cx, names, here) {
    const drag = this.drag;
    const drop = this.drop;
    if (drag === null) return false;
    this.drag = null;
    this.drop = null;
    this.moving = false;
    cx.notify();
    const click = here === drag.name && !drag.strayed;
    const lands = Boolean(drop) && drop.name !== drag.name;
    if (lands) {
      const rest = names.filter((name) => name !== drag.name);
      rest.splice(rest.indexOf(drop.name) + (drop.after ? 1 : 0), 0, drag.name);
      setShared(ORDER, rest);
    }
    return click;
  }

  entry(t, svc, term, names) {
    const asking = Boolean(term) && this.closing === term.address;
    const dot = div().size(7).flex_none().rounded_full();
    const ports = term ? this.ports?.[svc.name] : null; // undefined: not looked up yet
    const up = ports?.length > 0;
    const state = up ? `Listening on ${ports.join(", ")}` : ports ? "Open, nothing is listening" : "Open";
    const dragged = this.moving && this.drag.name === svc.name;
    // The bar that shows where the dragged entry would land: on this one's left or right edge.
    const land = this.moving && this.drop.name === svc.name && !dragged ? this.drop.after : null;
    return h_flex().relative().id(`service-${svc.name}`).h(22).pl(8).pr(term ? 3 : 8).gap(6).flex_none().items_center().rounded(6)
      .text_color(term ? t.foreground : t.muted).hover((s) => s.bg(t.hover)).cursor_pointer()
      .tooltip(`${term ? `${state}. Click to look at it` : `Click to open a shell in ${svc.cwd}`}. Right-click to rename`)
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "services", kind: "popup", width: 460, height: 150, props: { form: true, rename: svc.name, value: titleFor(svc.name) } });
      })
      .when(dragged, (el) => el.opacity(0.4))
      .when(land !== null, (el) => el.child(div().absolute().top(1).bottom(1).w(2).rounded(1).bg(t.accent)
        .when(land, (bar) => bar.right(-3)).when(!land, (bar) => bar.left(-3))))
      .on_mouse_down("left", (e) => {
        this.drag = { name: svc.name, x: e.position.x, y: e.position.y };
        this.drop = null;
        this.moving = false;
      })
      .on_mouse_move((e, cx) => { if (this.aim(e, svc.name)) cx.notify(); })
      .on_mouse_up("left", (e, cx) => {
        this.aim(e, svc.name);
        if (!this.release(cx, names, svc.name)) return;
        if (term) show(term.address);
        else this.open(svc, cx);
      })
      .child(!term ? dot.border(1.5).border_color(t.dim) : ports && !up ? dot.bg(t.dim) : dot.bg(t.done))
      .child(titleFor(svc.name))
      .when(up, (el) => el.child(div().id(`service-port-${svc.name}`).flex_none().text_size(11).text_color(t.dim)
        .child(`:${ports[0]}${ports.length > 1 ? ` +${ports.length - 1}` : ""}`)))
      .when(Boolean(term), (el) => el.child(div().id(`service-close-${svc.name}`).px(4).flex_none().rounded(4).text_size(11)
        .text_color(asking ? t.blocked : t.dim).hover((s) => s.bg(t.selected).text_color(asking ? t.blocked : t.foreground))
        .tooltip("Close this terminal. Whatever runs in it stops.")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.close(term, cx); })
        .child(asking ? "close?" : "×")));
  }

  form(t) {
    const p = props();
    return v_flex().id("service-form").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).gap(8).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child(p.rename ? "Rename" : "New terminal"))
        .child(div().text_size(11).text_color(t.dim).child(p.rename ? "Enter saves · Esc cancels" : "Enter opens · Esc cancels")))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(div().truncate().text_size(11.5).text_color(t.dim).child(p.rename ? "Shown in the strip exactly as you type it." : `A name for it (optional). Opens a shell in ${p.cwd}`));
  }

  render(cx) {
    if (props()?.form) return this.form(theme());
    if (props()?.bar) return this.bar(theme());
    if (Date.now() - this.beat > 12000) this.listen(cx);
    const t = theme();
    const live = terminals().filter((x) => x.state === "live");
    const presets = new Set(SERVICES.map((svc) => svc.name));
    const extras = live.filter((x) => x.labels?.service === "1" && !presets.has(x.name))
      .map((x) => ({ name: x.name }));
    const order = shared(ORDER) ?? [];
    const rank = (name) => (order.includes(name) ? order.indexOf(name) : order.length);
    const list = [...SERVICES, ...extras].map((svc, at) => ({ svc, at })).sort((a, b) => rank(a.svc.name) - rank(b.svc.name) || a.at - b.at).map((x) => x.svc);
    const names = list.map((svc) => svc.name);
    const open = live.filter((x) => names.includes(x.name));
    if (open.length && Date.now() - this.scanned >= SCAN && window()?.visible) this.scan(open, cx);
    const listing = JSON.stringify(list.map((svc) => ({ name: svc.name, title: titleFor(svc.name), open: live.some((x) => x.name === svc.name) })));
    if (listing !== this.listed) {
      this.listed = listing;
      cx.spawn(async () => { setShared("services.list", JSON.parse(listing)); });
    }
    return h_flex().size_full().px(10).gap(4).items_center().text_size(12)
      .child(div().flex_none().mr(4).text_size(11.5).font_medium().text_color(t.dim).child("Services"))
      // A release beside the entries still drops. One outside the strip never arrives here, so the
      // drag ends on the next move that reports no button held.
      .on_mouse_up("left", (_e, cx) => this.release(cx, names))
      .on_window_mouse_move((e, cx) => {
        if (this.drag === null || e.pressed_button === "left") return;
        this.drag = null;
        this.drop = null;
        this.moving = false;
        cx.notify();
      })
      .children(list.map((svc) => this.entry(t, svc, live.find((x) => x.name === svc.name), names)))
      .child(h_flex().id("service-add").size(22).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
        .hover((st) => st.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip("New terminal, in the focused pane's folder")
        .on_click(() => openOverlay({ mod: "services", kind: "popup", width: 460, height: 150,
          props: { form: true, cwd: panes().find((p) => p.focused)?.cwd ?? SERVICES[0].cwd } }))
        .child(svg("mods/workspace-chrome/plus.svg").size(12)));
  }
}
