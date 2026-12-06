import { expect, it } from 'vitest';
import { eurosCentimos } from './importes';

it('formatea los céntimos conservados por la Curva S fuera del rango seguro de Number', () => {
  expect(eurosCentimos('9007199254740993')).toBe('90.071.992.547.409,93 €');
  expect(eurosCentimos('-3334')).toBe('−33,34 €');
  expect(eurosCentimos('1803')).toBe('18,03 €');
});
