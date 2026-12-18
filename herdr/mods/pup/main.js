// Two small pixel dogs at the end of the services strip: a white long-haired pit mix and a
// black chihuahua. They sleep while no session is unread (stopped, and not opened since).
// While some are they sit up, the pit holding a ball, with how many beside them. The chihuahua
// hops for a new one, both wag when one is read, and at rest they play now and then: a tug on a
// rope, a bouncing ball, a play bow. A click goes to the unread session that has waited longest
// (the sidebar's "sessions.next", also on cmd-j). While the shown session works the pit is busy
// too, and the chihuahua looks on: it sniffs a page if the session last read something and
// digs through anything else. For a few seconds they also act out a test run (wag on a pass,
// ears down on a fail), a new pull request (mail) and a merge (a jump).
//
// The sidebar (mods/sessions) publishes the unread sessions as shared "sessions.waiting". The right
// panel (mods/brief) publishes what the shown session is busy with as shared "pup.doing" (a
// kind, "" when it is not working) and what it just did as shared "pup.act" ({ kind, at }).
// What moves is Herdr's own animation. The only timers end a move and start the next game.
// Sprites: art/*.svg, from make.py.

import { View, div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, shared, theme, window } from "herdr";

// One sprite pixel, px. The stage is 36 by 16. The chihuahua stands at its left facing right
// and the pit at its right facing left: each is [across, down, width, height] in sprite pixels.
const U = 1.5;
const WIDE = 36 * U;
const HIGH = 16 * U;
const CHI = [0, 6, 10, 10];
const PIT = [16, 0, 20, 16];
// How long the dogs act something out, ms, and how old an action may be to still be acted out.
const ACT = 3000;
const RECENT = 8000;
// How long the chihuahua hops for a session that starts to wait and both wag for one that
// stops, ms.
const HOP = 1500;
const GLAD = 3000;
// How often they play at rest and for how long, ms, and the games they take turns at.
const REST = 25000;
const PLAY = 4500;
const GAMES = ["tug", "ball", "bow"];

// What the dogs do in each mood. `chi` and `pit` say how each one is ({ body, sad, wag, hop,
// bob }, see dog()). `item` is what lies between them ([sprite, across, down, width, height]),
// drawn under the pit when `under`.
const BALL = ["ball", 12, 4, 4, 4];
const SCENES = {
  // what the shown session is busy with, or just did
  edit: { chi: { wag: true }, pit: { body: "down", bob: 300 }, item: ["dirt", 12, 10, 4, 4], flicker: true },
  read: { chi: { wag: true }, pit: { body: "down", bob: 800 }, item: ["page", 13, 11, 4, 5], under: true },
  pass: { chi: { wag: true }, pit: { wag: true } },
  fail: { chi: { sad: true }, pit: { sad: true } },
  pr: { chi: { wag: true }, pit: { wag: true }, item: ["mail", 11, 4, 5, 4] },
  merge: { chi: { wag: true, hop: 400 }, pit: { wag: true, hop: 400 }, confetti: true },
  // the games
  tug: { chi: { body: "down" }, pit: { body: "down" }, item: ["rope", 9, 12, 7, 3], sway: 500 },
  ball: { chi: { wag: true, hop: 450 }, pit: { wag: true }, item: ["ball", 11, 11, 4, 4], bounce: 900 },
  bow: { chi: { body: "down", hop: 350 }, pit: { body: "down", bob: 500 }, item: ["ball", 11, 12, 4, 4] },
};
const CONFETTI = ["#e5534b", "#f2c14e", "#5fb4e8", "#7bd88f", "#c792ea", "#f4efe6"];

const sprite = (name, x, y, w, h) => image(`mods/pup/art/${name}.svg`).absolute().left(x * U).top(y * U).w(w * U).h(h * U);

// One dog at its place on the stage. Sitting, it has ears (down when `sad`) and a tail (two,
// cross-faded, when it wags). It jumps every `hop` ms or dips every `bob` ms.
const dog = (who, [x, y, w, h], { body = "sit", sad, wag, hop, bob } = {}) => div().absolute().left(x * U).top(y * U).w(w * U).h(h * U)
  .child(div().id(`pup-${who}`).absolute().left(0).top(0).w(w * U).h(h * U)
    .when(Boolean(hop), (el) => el.loop("top", { from: 0, to: -4, period: hop }))
    .when(Boolean(bob), (el) => el.loop("top", { from: 0, to: 1.5, period: bob }))
    .child(sprite(`${who}-${body}`, 0, 0, w, h))
    .when(body === "sit", (el) => el.child(sprite(`${who}-ears-${sad ? "down" : "up"}`, 0, 0, w, h))
      .when(!wag, (tail) => tail.child(sprite(`${who}-tail-a`, 0, 0, w, h)))
      .when(Boolean(wag), (tail) => tail
        .child(sprite(`${who}-tail-a`, 0, 0, w, h).loop("opacity", { from: 1, to: 0, period: 260, easing: "linear" }))
        .child(sprite(`${who}-tail-b`, 0, 0, w, h).loop("opacity", { from: 0, to: 1, period: 260, easing: "linear" })))));

export default class Pup extends View {
  init() {
    this.held = null; // the waiting sessions as last drawn; null before the first draw
    this.mood = null; // what the dogs are doing for now: "hop", "glad" or a key of SCENES
    this.until = 0; // when that ends
    this.acted = 0; // the `at` of the action last acted out
    this.resting = false; // the next game is on its way
    this.game = 0; // how many games they have played
  }

  // Does `mood` for `ms`, then one more draw puts the dogs back.
  act(mood, ms, cx) {
    this.mood = mood;
    this.until = Date.now() + ms;
    cx.timer.after(ms + 30, (cx) => cx.notify());
  }

  render(cx) {
    const t = theme();
    const waiting = shared("sessions.waiting") ?? [];
    const doing = shared("pup.doing");
    const did = shared("pup.act");
    if (this.held && waiting.some((id) => !this.held.includes(id))) this.act("hop", HOP, cx);
    else if (this.held?.some((id) => !waiting.includes(id))) this.act("glad", GLAD, cx);
    this.held = waiting;
    if (did && did.at !== this.acted) {
      this.acted = did.at;
      if (SCENES[did.kind] && Date.now() - did.at < RECENT) this.act(did.kind, ACT, cx);
    }
    if (!this.resting) {
      this.resting = true;
      cx.timer.after(REST, (cx) => {
        this.resting = false;
        // Only dogs sitting at rest play: not asleep, not busy, not in the middle of a move.
        if (window()?.visible && this.until < Date.now() && !shared("pup.doing") && shared("sessions.waiting")?.length)
          this.act(GAMES[this.game++ % GAMES.length], PLAY, cx);
        cx.notify();
      });
    }
    const mood = this.until > Date.now() ? this.mood : null;
    const rest = waiting.length ? { item: BALL } : { chi: { body: "sleep" }, pit: { body: "sleep" } };
    const scene = mood === "hop" ? { ...rest, chi: { hop: 300 } }
      : mood === "glad" ? { chi: { wag: true }, pit: { wag: true }, item: rest.item }
      : SCENES[mood] ?? (doing ? SCENES[doing === "read" ? "read" : "edit"] : rest);
    const [name, x, y, w, h] = scene.item ?? [];
    // An image fades in a loop but does not move in one, so what moves is the box around it.
    const item = name ? div().absolute().left(x * U).top(y * U).w(w * U).h(h * U)
      .child(div().id("pup-item").absolute().left(0).top(0).w(w * U).h(h * U)
        .when(Boolean(scene.bounce), (el) => el.loop("top", { from: 0, to: (1 - y) * U, period: scene.bounce }))
        .child(sprite(name, 0, 0, w, h).when(Boolean(scene.flicker), (el) => el.loop("opacity", { from: 1, to: 0.2, period: 240 })))) : null;
    const stage = div().id("pup-stage").absolute().left(0).top(0).w(WIDE).h(HIGH)
      .when(Boolean(scene.sway), (el) => el.loop("left", { from: -1.5, to: 1.5, period: scene.sway }))
      .child(dog("chi", CHI, scene.chi))
      .when(Boolean(item) && Boolean(scene.under), (el) => el.child(item))
      .child(dog("pit", PIT, scene.pit))
      .when(Boolean(item) && !scene.under, (el) => el.child(item));
    const tip = waiting.length
      ? `${waiting.length} unread ${waiting.length === 1 ? "session" : "sessions"}. Click for the longest wait (cmd-j)`
      : "Nothing unread";
    return h_flex().id("pup").size_full().pr(10).gap(5).items_center().justify_end().tooltip(tip)
      .when(waiting.length > 0, (el) => el.cursor_pointer().on_click(() => run("sessions.next")))
      .child(div().relative().w(WIDE).h(HIGH).flex_none().child(stage)
        .when(Boolean(scene.confetti), (el) => el.children(CONFETTI.map((color, i) => div().absolute().left(i * 10).size(2.5).bg(color)
          .loop("top", { from: -6, to: HIGH, period: 900 + i * 170, easing: "linear" })))))
      .when(waiting.length > 0, (el) => el.child(div().id("pup-count").flex_none().text_size(11).font_semibold().text_color(t.blocked).child(String(waiting.length))));
  }
}
