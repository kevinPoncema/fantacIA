export function clampPositiveInt(
  rawValue: number | undefined,
  defaultValue: number,
  maxValue: number,
): number {
  if (!rawValue || !Number.isInteger(rawValue) || rawValue < 1) {
    return defaultValue;
  }
  return Math.min(rawValue, maxValue);
}
