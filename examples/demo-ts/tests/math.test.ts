import { describe, expect, it } from 'vitest';
import { add } from '../src/math.js';

describe('add', () => {
  it('adds two positive integers', () => {
    expect(add(2, 3)).toBe(5);
  });
});
