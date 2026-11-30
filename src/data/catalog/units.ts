export type MeasurementUnit = "mm" | "cm" | "m" | "in";

const UNIT_SCALE: Record<MeasurementUnit, number> = { mm: 1, cm: 0.1, m: 0.001, in: 1 / 25.4 };

/** Converts a millimetre length into the unit the user reads. */
export function convertLength(valueInMm: number, unit: MeasurementUnit): number {
  return valueInMm * UNIT_SCALE[unit];
}

export function millimetersPerUnit(unit: MeasurementUnit): number {
  return 1 / UNIT_SCALE[unit];
}
