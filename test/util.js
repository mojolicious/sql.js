import assert from 'node:assert/strict';
import test from 'node:test';
import {escapeIdentifier, escapeLiteral} from '../src/sql.ts';

test('Util', async t => {
  await t.test('escapeIdentifier', () => {
    assert.equal(escapeIdentifier(''), '""');
    assert.equal(escapeIdentifier('0'), '"0"');
    assert.equal(escapeIdentifier("Ain't misbehaving "), `"Ain't misbehaving "`);
    assert.equal(escapeIdentifier('NULL'), '"NULL"');
    assert.equal(escapeIdentifier('some"identifier'), '"some""identifier"');
    assert.equal(escapeIdentifier(['some"identifier']), '"some""identifier"');
    assert.equal(escapeIdentifier(23), '"23"');
  });

  await t.test('escapeLiteral', () => {
    assert.equal(escapeLiteral(''), "''");
    assert.equal(escapeLiteral('0'), "'0'");
    assert.equal(escapeLiteral("Ain't misbehaving "), "'Ain''t misbehaving '");
    assert.equal(escapeLiteral('NULL'), "'NULL'");
    assert.equal(escapeLiteral('some"identifier'), `'some"identifier'`);
    assert.equal(escapeLiteral(`backslash \\all' \the things`), ` E'backslash \\\\all'' \the things'`);
    assert.equal(escapeLiteral(["' or 'a'='a"]), "''' or ''a''=''a'");
    assert.equal(escapeLiteral(23), "'23'");
  });
});
