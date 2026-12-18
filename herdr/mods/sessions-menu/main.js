// The right-click menus of the Sessions sidebar: a space's, and a session's tab's. They are
// Herdr's own (the space menu in mods/sheet-side with the few things it takes from spaces.js,
// and the tab menu in mods/menu), with one change: Rename opens the box the sidebar hands
// over (props().rename), which starts from the name shown. Herdr's own box starts empty for
// a name nobody typed.
// And one of the sidebar's own: the menu of a kept space, one with nothing open (`menu: "kept"`).
// It starts a terminal or an agent in the space's folder, or stops keeping it.
// And the menu of a closed session (`menu: "gone"`): it reopens it, peeks at it or removes it.

import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, exec, keys, knownAgents, layoutOptions, openOverlay, panes, props, run, setShared, shared, spaces, theme, window } from "herdr";

// The agents each machine last reported, where Herdr's own + menu (mods/new-menu) keeps them.
const KNOWN = "new-menu.agents";

function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
const DEFAULT_COLOR = PALETTE[0][0];
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
const markFill = (t, color) => lettersOn() && STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color);
const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

function icon(name, size) {
  return svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
}

export default class SessionsMenu extends View {
  init(_props, cx) {
    this.options = props() ?? {};
    this.at = 0;
    this.colors = false;
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.agents = [];
    const kept = this.options.menu === "kept" && this.options.kept;
    if (kept) {
      const where = kept.machine ?? "";
      this.agents = shared(KNOWN)?.[where] ?? [];
      cx.spawn(async cx => {
        try {
          this.agents = await knownAgents({ on: kept.machine });
          setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
          cx.notify();
        } catch {}
      });
      return;
    }
    const space = this.options.menu === "space" && spaces().find(s => s.id === this.options.space);
    const cwd = space && place(space, panes());
    if (!cwd) return;
    cx.spawn(async cx => {
      try {
        const on = space.machine;
        const [top, common] = await Promise.all([
          exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
          exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
        ]);
        if (top.code === 0 && common.code === 0) {
          this.git = common.stdout.replace(/\n$/, "") === `${top.stdout.replace(/\n$/, "")}/.git` ? "main" : "linked";
          cx.notify();
        }
      } catch {}
    });
  }

  items() {
    const { menu, space, tab, rename, review, todo, unread, kept, peek } = this.options;
    if (menu === "kept") {
      const start = argv => () => {
        closeOverlay(props().overlay);
        run("space.new", { ...(kept.named ? { name: kept.name } : {}), ...(kept.folder ? { folder: kept.folder } : {}), machine: kept.machine ?? "", ...(argv ? { argv } : {}) });
      };
      return [
        { label: "Terminal", art: { icon: "icons/shell.svg", tint: true }, action: start(null) },
        ...this.agents.filter(a => a.installed).map(a => ({ label: a.name, art: a, action: start(a.run) })),
        // The sidebar reads this and takes the space off its list.
        { label: "Remove", icon: "x", separated: true, action: () => {
          closeOverlay(props().overlay);
          setShared("sessions.unkeep", kept.key);
        } },
      ];
    }
    // The key beside an item: `pane.split:right` binds pane.split with { direction: "right" }.
    const command = (label, icon, name, args) => ({ label, icon, hint: formatShortcut(keys().find(b => b.section === "global"
      && (b.action === name || b.action === `${name}:${Object.values(args)[0]}`))?.keys, window()?.platform === "macos"), action: () => {
      closeOverlay(props().overlay);
      run(name, args);
    } });
    // The sidebar knows whose menu this is, and hands over the peek box (mods/closed-peek).
    if (menu === "gone") return [
      command("Reopen", "terminal", "sessions.closed-reopen", {}),
      { label: "Peek", icon: "search", action: () => {
        closeOverlay(props().overlay);
        openOverlay(peek);
      } },
      { ...command("Remove", "x", "sessions.closed-remove", {}), separated: true },
    ];
    const worktree = (label, action) => ({ label, icon: "git-branch", action: () => {
      closeOverlay(props().overlay);
      openOverlay({ mod: "worktree", kind: "dialog",
        ...(action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }),
        props: { space, action } });
    } });
    const name = { ...command("Rename", "square-pen", `${menu}.rename`, {}), action: () => {
      closeOverlay(props().overlay);
      openOverlay(rename);
    } };
    if (menu === "tab") return [
      name,
      command("New tab", "plus", "tab.new", { space }),
      // The todo box (mods/todo), about this session: the sidebar hands it over.
      ...(todo ? [{ label: "Add todo", icon: "check", action: () => {
        closeOverlay(props().overlay);
        openOverlay(todo);
      } }] : []),
      // "Mark as unread" or "Mark as read": the sidebar says which, and knows whose menu this is.
      ...(unread ? [command(unread, "circle-check", "sessions.unread-menu", {})] : []),
      // "Move to Reviews" or "Move out of Reviews": the sidebar knows whose menu this is.
      ...(review ? [command(review, "git-compare", "sessions.review", {})] : []),
      { ...command("Close", "x", "tab.close", { id: tab }), separated: true },
    ];
    return [
      name,
      ...(this.git ? [worktree("New worktree", "new"), worktree("Open worktree", "open")] : []),
      ...(this.git === "linked" ? [worktree("Remove worktree", "remove")] : []),
      { label: "Color", icon: "circle-check", action: () => { this.colors = !this.colors; this.colorAt = -1; } },
      { ...command("Close", "x", "space.close", { id: space }), separated: true },
    ];
  }

  chooseColor(token) {
    const id = this.options.space;
    if (spaces().some(s => s.id === id)) setShared("space.colors", { ...(shared("space.colors") ?? {}), [id]: token });
    closeOverlay(props().overlay);
  }

  render() {
    const t = theme();
    const menu = this.items();
    const selected = shared("space.colors")?.[this.options.space] ?? DEFAULT_COLOR;
    return v_flex().id("sheet-side-menu").track_focus(this.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.colors) { this.colors = false; this.colorAt = -1; }
          else closeOverlay(props().overlay);
        } else if (e.key === "up" || e.key === "down") {
          this.colorAt = -1;
          this.at = (this.at + (e.key === "down" ? 1 : menu.length - 1)) % menu.length;
        } else if (this.colors && (e.key === "left" || e.key === "right")) {
          const count = PALETTE.length;
          this.colorAt = this.colorAt < 0 ? (e.key === "right" ? 0 : count - 1)
            : (this.colorAt + (e.key === "right" ? 1 : count - 1)) % count;
        } else if (e.key === "enter") {
          if (this.colors && this.colorAt >= 0) this.chooseColor(PALETTE[this.colorAt][0]);
          else menu[this.at]?.action();
        } else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(menu.flatMap((item, i) => {
        const color = item.label === "Color";
        const row = h_flex().id(`menu-item-${i}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => {
            this.at = i;
            item.action();
            cx.notify();
          })
          .child(!item.art ? icon(item.icon, 14).text_color(t.muted)
            : item.art.tint ? svg(item.art.icon).size(14).flex_none().text_color(t.foreground) : image(item.art.icon).size(14).flex_none())
          .child(div().flex_1().truncate().child(item.label))
          .when(Boolean(item.hint), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(item.hint)))
          .when(color, el => el.child(icon(`chevron-${this.colors ? "down" : "right"}`, 11).text_color(t.dim)));
        if (item.separated) return [v_flex().flex_none().child(div().mx(7).my(4).h(1).bg(t.border)).child(row)];
        if (!color || !this.colors) return [row];
        return [row, h_flex().h(33).px(6).gap(3).items_center().children(PALETTE.map(([token, name], j) =>
          h_flex().id(`swatch-${token}`).size(28).items_center().justify_center().rounded(5)
            .tooltip(name).cursor_pointer().hover(s => s.bg(t.hover))
            .when(j === this.colorAt, el => el.bg(t.selected))
            .on_click(() => this.chooseColor(token))
            .child(h_flex().size(16).items_center().justify_center().rounded(4).bg(markFill(t, token))
              .when(token === selected, el => el.child(icon("check", 11).text_color(t.chrome))))))];
      }));
  }
}
