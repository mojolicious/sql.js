import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {escapeIdentifier, escapeLiteral, sql, sqlUnsafe, SQLGenerator, Statement} from '../src/sql.ts';

// What examples can use without importing or making it
const api = {escapeIdentifier, escapeLiteral, generator: new SQLGenerator(), sql, sqlUnsafe, SQLGenerator, Statement};

// In a block of its own, so an example can make a generator too
function evaluate(code) {
  return new Function(...Object.keys(api), `{\n${code}\n}`)(...Object.values(api));
}

// The comment above an example says what it generates: a statement that can be followed by a line with its values,
// the whole result as an object, or "Error:" with the message of an exception
function checkExample(setup, code, comment) {
  const run = () => evaluate(`${setup}return ${code.replace(/^const .+? = /, '')}`);

  const expected = comment.join(' ');
  if (expected.startsWith('Error: ')) return assert.throws(run, {message: expected.slice(7)}, code);

  const result = run();
  const query = result instanceof Statement ? result.toQuery() : result;
  if (expected.startsWith('{')) return assert.deepEqual(query, evaluate(`${setup}return ${expected}`), code);

  const start = comment.findIndex(line => line.startsWith('['));
  const text = (start === -1 ? comment : comment.slice(0, start)).join(' ');
  const values = start === -1 ? [] : evaluate(`${setup}return ${comment.slice(start).join(' ')}`);
  assert.deepEqual(query, {text, values}, code);
}

// Code without a comment above it is there for the examples that follow in the same block
function checkExamples(file) {
  const markdown = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

  let checked = 0;
  for (const [, block] of markdown.matchAll(/```js\n(.+?)```/gs)) {
    let setup = '';
    for (const example of block.trim().split('\n\n')) {
      const lines = example.split('\n');
      const comment = [];
      while (lines[0].startsWith('//')) comment.push(lines.shift().slice(2).trim());
      const code = lines.join('\n');

      if (comment.length > 0) {
        checkExample(setup, code, comment);
        checked++;
      }
      if (code.startsWith('const ')) setup += `${code}\n`;
    }
  }

  return checked;
}

test('Documentation', async t => {
  await t.test('README', () => {
    assert.ok(checkExamples('README.md') > 0);
  });

  await t.test('Tutorial', () => {
    assert.ok(checkExamples('docs/Tutorial.md') > 0);
  });
});
