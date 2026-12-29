import assert from 'node:assert/strict';
import test from 'node:test';
import {SQLGenerator} from '../src/sql.ts';
import corpus from './support/corpus.js';

// The tests of SQL::Abstract::XS in the notation used here, with what its statements generate here. Where the Perl
// module does something else, that is the "original" next to it, with the name of the reason scripts/corpus.js has
// for it. That script writes all of it, and takes no difference without a reason.
test('Corpus', async t => {
  for (const section of corpus) {
    await t.test(section.title, () => {
      const generator = new SQLGenerator(section.options);
      for (const c of section.cases) {
        if (c.error === undefined) {
          const expected = {text: c.sql, values: c.values};
          assert.deepEqual(c.js(generator).toQuery({placeholder: '?'}), expected, c.perl);
        } else {
          assert.throws(() => c.js(generator), {message: c.error}, c.perl);
        }
      }
    });
  }
});
