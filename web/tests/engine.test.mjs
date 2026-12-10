import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fill, wrap, prepare, missingSlots, keyframePrompt, speechBounds, timeScenes, clipSeconds, neededSlots } from "../js/engine.js";

const T = (n) => JSON.parse(readFileSync(new URL(`../templates/${n}.json`, import.meta.url)));
const emj = JSON.parse(readFileSync(new URL("../../examples/emj-deodorant/brief.json", import.meta.url)));

test("fill resolves slots that point at other slots", () => {
  assert.equal(fill("{A} and {B}", { A: "x", B: "{A}!" }), "x and x!");
  assert.equal(fill("{MISSING}", {}), "{MISSING}");
});

test("balanced wrap never leaves a lonely last word", () => {
  const lines = wrap("They leave white marks and smell like chemicals", 30, true);
  assert.ok(lines.at(-1).includes(" "), lines.join("|"));
  assert.equal(lines.length, wrap("They leave white marks and smell like chemicals", 30).length);
});

test("EMJ brief fills every slot of tweet-header-ugc", () => {
  assert.deepEqual(missingSlots(T("tweet-header-ugc"), emj.slots), []);
  assert.ok(missingSlots(T("tweet-header-ugc"), {}).includes("PRODUCT"));
});

test("prepare describes the product instead of naming it in image prompts", () => {
  const p = prepare(T("tweet-header-ugc"), emj);
  const reveal = p.scenes.find((s) => s.role === "reveal");
  assert.ok(!reveal.keyframe.includes("{"), reveal.keyframe);
  assert.equal(p.scenes[1].text, "Most drugstore deodorants are garbage");
  assert.ok(keyframePrompt(p.scenes[0], p.mediaAspect).endsWith("1:1. No captions, no added text."));
});

test("hook variants swap only the first scene", () => {
  const t = T("tweet-header-ugc");
  const a = prepare(t, emj, 0), b = prepare(t, emj, 2);
  assert.notEqual(a.scenes[0].line + a.scenes[0].keyframe, b.scenes[0].line + b.scenes[0].keyframe);
  assert.equal(a.scenes[3].keyframe, b.scenes[3].keyframe);
  assert.throws(() => prepare(t, emj, 9));
});

test("same_person_as marks casting", () => {
  const p = prepare(T("ugc-review-demo"), { slots: { PRODUCT: "Lune" }, look: "plum bra" });
  assert.ok(p.scenes.some((s) => s._cast));
});

test("speech bounds skip leading and trailing silence", () => {
  const log = "silence_start: 0\nsilence_end: 0.62\nsilence_start: 3.9\n";
  const b = speechBounds(log, 5);
  assert.ok(Math.abs(b.start - 0.5) < 1e-9);
  assert.equal(b.end, 3.9);
  assert.deepEqual(speechBounds("", 4), { start: 0, end: 4 });
});

test("scenes stretch to fit a longer voiceover", () => {
  const p = prepare(T("tweet-header-ugc"), emj);
  const total = timeScenes(p.scenes, { 2: 6 }, false);
  assert.equal(p.scenes[1].final, 6.25);
  assert.ok(total > 30);
});

test("clip length respects model limits", () => {
  assert.equal(clipSeconds("kling-3.0", 2.1), 3);
  assert.equal(clipSeconds("kling-3.0", 22), 15);
});

test("neededSlots lists template slots first", () => {
  assert.equal(neededSlots(T("tweet-header-ugc"))[0], "HEADER");
});

import { normalizeTemplate } from "../js/normalize.js";
test("normalize keeps the built-in templates working and fixes AI output", () => {
  const t = normalizeTemplate(T("tweet-header-ugc"));
  assert.equal(t.layout, "tweet");
  assert.equal(t.scenes.length, 8);
  assert.deepEqual(missingSlots(t, emj.slots), []);
  const ai = normalizeTemplate({ name: "My Ad!", scenes: [{ role: "hook", start: 0, end: 2.4, vo: "Try {THING}", same_person_as: null, type: "talking" },
    { role: "weird", duration: "x", same_person_as: 1, keyframe_prompt: "{PRODUCT} on a table" }] });
  assert.equal(ai.name, "my-ad");
  assert.equal(ai.scenes[0].duration, 2.4);
  assert.equal(ai.scenes[1].same_person_as, 1);
  assert.equal(ai.scenes[0].same_person_as, undefined);
  assert.ok(ai.slots.THING && ai.slots.PRODUCT);
  assert.throws(() => normalizeTemplate({ scenes: [] }));
});

test("fill drops a word the slot value repeats", () => {
  assert.equal(fill("It {B}. Most generic {X} is bad.", { B: "it stays on", X: "generic deodorant" }), "It stays on. Most generic deodorant is bad.");
  assert.equal(fill("no slots that that", {}), "no slots that that");
});
