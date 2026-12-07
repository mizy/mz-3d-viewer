import assert from "node:assert/strict";
import { test } from "node:test";
import { probePressure } from "../../src/postprocessing/fields/pressure.ts";

function plate(association, values) {
  return { position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), index: null, pressure: { association, values } };
}

function close(actual, expected, epsilon = 1e-9) {
  assert.ok(actual !== null && Math.abs(actual - expected) <= epsilon, `${actual} should be near ${expected}`);
}

test("point data interpolates with barycentric weights", () => {
  const part = plate("point", [0, 10, 20]);
  close(probePressure(part, 0, [0, 0, 0]), 0);
  close(probePressure(part, 0, [1, 0, 0]), 10);
  close(probePressure(part, 0, [0.5, 0.5, 0]), 15);
  close(probePressure(part, 0, [0.25, 0.25, 0]), 7.5);
});

test("cell data returns the triangle value", () => {
  assert.equal(probePressure(plate("cell", [42]), 0, [0.2, 0.2, 0]), 42);
});

test("external queries must lie on the triangle", () => {
  const part = plate("point", [0, 10, 20]);
  assert.equal(probePressure(part, 0, [2, 2, 0], true), null);
  assert.equal(probePressure(part, 0, [0.25, 0.25, 1], true), null);
  close(probePressure(part, 0, [0.25, 0.25, 0], true), 7.5);
  assert.equal(probePressure(plate("cell", [42]), 0, [2, 2, 0], true), null);
});

test("screen picks outside the triangle clamp to its edge weights", () => {
  close(probePressure(plate("point", [0, 10, 20]), 0, [2, 2, 0]), 15);
});

test("invalid triangle numbers and missing fields return null", () => {
  const part = plate("point", [0, 10, 20]);
  assert.equal(probePressure(part, -1, [0, 0, 0]), null);
  assert.equal(probePressure(part, 1, [0, 0, 0]), null);
  assert.equal(probePressure(part, 0.5, [0, 0, 0]), null);
  assert.equal(probePressure({ ...part, pressure: undefined }, 0, [0, 0, 0]), null);
});

test("a degenerate triangle returns null", () => {
  const part = { ...plate("point", [1, 2, 3]), position: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]) };
  assert.equal(probePressure(part, 0, [0.5, 0, 0]), null);
});
