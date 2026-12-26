import { clampPositiveInt } from '../../../src/common/helpers/pagination.helper';

describe('clampPositiveInt', () => {
  it('U-CMN-01: clamps valid integers to maxValue and falls back to default on invalid inputs', () => {
    expect(clampPositiveInt(10, 20, 100)).toBe(10);
    expect(clampPositiveInt(250, 20, 100)).toBe(100);
    expect(clampPositiveInt(undefined, 20, 100)).toBe(20);
    expect(clampPositiveInt(0, 20, 100)).toBe(20);
    expect(clampPositiveInt(-5, 20, 100)).toBe(20);
    expect(clampPositiveInt(Number.NaN, 20, 100)).toBe(20);
    expect(clampPositiveInt(3.7, 20, 100)).toBe(20);
  });
});
