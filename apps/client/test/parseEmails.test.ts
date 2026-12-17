import { describe, expect, it } from 'vitest';
import { parseEmails } from '../src/net/api';

describe('parseEmails', () => {
  it('finds addresses however they are pasted', () => {
    expect(parseEmails('a@x.com, B@X.com\nc@y.org; "Dee Dee" <dee@z.net>  e@w.io')).toEqual([
      'a@x.com',
      'b@x.com',
      'c@y.org',
      'dee@z.net',
      'e@w.io',
    ]);
  });

  it('removes duplicates and ignores text that is not an address', () => {
    expect(parseEmails('pat@x.com pat@X.com hello world')).toEqual(['pat@x.com']);
    expect(parseEmails('')).toEqual([]);
  });
});
