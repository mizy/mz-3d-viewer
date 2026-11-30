export const PRESSURE_COLORS = ["#2854a7", "#f4f3e8", "#bc302d"] as const;

export function pressureFraction(value: number, [min, max]: readonly [number, number]): number {
  if (min === max) return 0.5;
  const span = max - min;
  return Number.isFinite(span) ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2);
}
