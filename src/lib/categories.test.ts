import { expect, it } from 'vitest';
import { CATEGORIES } from '../types';
import { BUILT_IN_CATEGORIES } from '../../functions/src/categories';

it('offers Claude the same categories the app has', () => {
  expect([...BUILT_IN_CATEGORIES]).toEqual([...CATEGORIES]);
});
