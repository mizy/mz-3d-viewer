import assert from "node:assert/strict";
import { test } from "node:test";
import { convertLength, millimetersPerUnit } from "../../src/data/catalog/units.ts";
import { pressureFraction } from "../../src/postprocessing/presentation/pressureScale.ts";

function close(actual, expected, epsilon = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);
}

test("convertLength converts millimetres to each display unit", () => {
  close(convertLength(25.4, "in"), 1);
  close(convertLength(1000, "m"), 1);
  close(convertLength(10, "cm"), 1);
  assert.equal(convertLength(7, "mm"), 7);
});

test("millimetersPerUnit is the inverse of convertLength", () => {
  for (const unit of ["mm", "cm", "m", "in"]) {
    close(convertLength(millimetersPerUnit(unit), unit), 1);
  }
  close(millimetersPerUnit("in"), 25.4);
});

test("pressureFraction maps the range linearly without clamping", () => {
  assert.equal(pressureFraction(5, [0, 10]), 0.5);
  assert.equal(pressureFraction(0, [0, 10]), 0);
  assert.equal(pressureFraction(15, [0, 10]), 1.5);
});

test("pressureFraction centres a flat range", () => {
  assert.equal(pressureFraction(3, [3, 3]), 0.5);
});

test("pressureFraction survives a span that overflows a double", () => {
  const range = [-Number.MAX_VALUE, Number.MAX_VALUE];
  close(pressureFraction(0, range), 0.5);
  close(pressureFraction(Number.MAX_VALUE, range), 1);
});
