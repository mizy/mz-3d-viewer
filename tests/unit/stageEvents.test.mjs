import assert from "node:assert/strict";
import { test } from "node:test";
import { createEventEmitter, createStageEvents } from "../../src/viewer/stageEvents.ts";

test("on deduplicates by reference, off is idempotent, and stages are independent", () => {
  const a = createStageEvents();
  const b = createStageEvents();
  let calls = 0;
  const draw = () => calls++;
  a.on("render", draw);
  a.on("render", draw);
  b.on("render", draw);
  a.fire("render");
  assert.equal(calls, 1);
  a.off("render", draw);
  a.off("render", draw);
  a.fire("render");
  assert.equal(calls, 1);
  b.fire("render");
  assert.equal(calls, 2);
});

test("listeners changed during fire take effect on the next frame", () => {
  const events = createStageEvents();
  const calls = [];
  const old = () => calls.push("old");
  const next = () => calls.push("next");
  events.on("render", () => {
    events.off("render", old);
    events.on("render", next);
  });
  events.on("render", old);
  events.fire("render");
  events.fire("render");
  assert.deepEqual(calls, ["old", "next"]);
});

test("disposal stops pending callbacks and prevents subsequent subscriptions", () => {
  const events = createStageEvents();
  const unexpected = () => assert.fail("render fired after disposal");
  events.on("render", events.dispose);
  events.on("render", unexpected);
  events.fire("render");
  events.on("render", unexpected);
  events.fire("render");
});

test("a failing listener is reported without stopping the remaining subscribers", () => {
  const errors = [];
  const calls = [];
  const events = createEventEmitter((event, error) => errors.push([event, error.message]));
  const failure = Error("bad subscriber");
  events.on("render", () => { throw failure; });
  events.on("render", () => calls.push("next"));
  events.fire("render");
  assert.deepEqual(errors, [["render", "bad subscriber"]]);
  assert.deepEqual(calls, ["next"]);
});
