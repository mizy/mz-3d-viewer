import assert from "node:assert/strict";
import { test } from "node:test";
import { History } from "../../src/viewer/commands.ts";
import { ResourceScope } from "../../src/viewer/resourceScope.ts";
import { runWorkerTask } from "../../src/loaders/files/workerTask.ts";
import { SceneSelection } from "../../src/interaction/picking/selection.ts";

test("hover invalidates appearance without publishing a selection", () => {
  const changes = [], hover = [];
  const selection = new SceneSelection(Object.is, id => changes.push(id), id => hover.push(id));
  selection.register("A");
  const part = { modelId: "A", partIndex: 0, edge: null, face: null };
  selection.hover(part);
  selection.hover(null);
  selection.select("A", part);
  assert.deepEqual(hover, ["A", "A"]);
  assert.deepEqual(changes, ["A"]);
});

test("one gesture has one undo, new edits replace redo, and removing a model drops its edits", () => {
  const history = new History();
  const gesture = {};
  let value = 0;
  const set = next => {
    const previous = value;
    value = next;
    history.record({ label: "move", modelIds: ["A"], run: () => { value = next; }, undo: () => { value = previous; } }, gesture);
  };
  set(10);
  set(20);
  history.undo();
  assert.equal(value, 0);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(value, 20);
  history.undo();
  set(30);
  assert.equal(history.canRedo, false);
  history.forget("A");
  assert.equal(history.undo(), false);
});

test("failed commands do not discard the undo or redo entry", () => {
  const history = new History();
  const fail = () => { throw Error("rejected"); };
  history.execute({ label: "first", run() {}, undo: fail });
  assert.throws(() => history.undo(), /rejected/);
  assert(history.canUndo);
  history.execute({ label: "second", run() {}, undo() {} });
  history.undo();
  assert.throws(() => history.execute({ label: "third", run: fail, undo() {} }), /rejected/);
  assert(history.canRedo);
});

test("scope disposes in reverse order once, including after a failing cleanup", () => {
  const scope = new ResourceScope();
  const calls = [];
  scope.add({ dispose: () => calls.push(1) });
  const release = scope.defer(() => calls.push(2));
  release();
  scope.defer(() => { throw Error("failed"); });
  scope.defer(() => calls.push(3));
  assert.throws(() => scope.dispose(), AggregateError);
  scope.dispose();
  scope.defer(() => calls.push(4));
  assert.deepEqual(calls, [3, 1, 4]);
});

test("worker cancellation preserves reasons, terminates once, and ignores late replies", async () => {
  const controller = new AbortController();
  const buffer = new ArrayBuffer(8);
  let calls = 0, terminated = 0;
  const worker = {
    postMessage(request, transfer) { assert.equal(transfer[0], buffer); },
    terminate() { terminated++; }
  };
  const input = { create: () => worker, request: {}, transfer: [buffer], signal: controller.signal,
    onMessage(data, settle) { calls++; settle(data); } };
  const pending = runWorkerTask(input);
  const reason = Error("removed");
  controller.abort(reason);
  worker.onmessage({ data: 1 });
  await assert.rejects(pending, error => error === reason);
  await assert.rejects(runWorkerTask(input), error => error === reason);
  assert.equal(terminated, 1);
  assert.equal(calls, 0);
});

test("worker success, malformed replies, decoder and transfer failures release the worker", async () => {
  for (const mode of ["success", "malformed", "decode", "transfer"]) {
    let released = 0;
    const worker = {
      terminate() { released++; },
      postMessage() {
        if (mode === "transfer") throw Error(mode);
        if (mode === "malformed") this.onmessageerror();
        else this.onmessage({ data: 42 });
      }
    };
    const result = runWorkerTask({ create: () => worker, request: 1, onMessage(data, settle) {
      if (mode === "decode") throw Error(mode);
      settle(data);
    } });
    if (mode === "success") assert.equal(await result, 42);
    else await assert.rejects(result);
    assert.equal(released, 1);
  }
});
