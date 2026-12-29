import assert from 'node:assert/strict';
import test from 'node:test';
import {sql, SQLGenerator} from '../src/sql.ts';

// The tests of SQL::Abstract::Pg, which SQL::Abstract::XS has too, in the notation used here
test('PostgreSQL', async t => {
  const generator = new SQLGenerator();
  const same = (statement, text, values = []) => assert.deepEqual(statement.toQuery(), {text, values});
  const fails = (fn, message) => assert.throws(fn, {message});

  await t.test('Basics', () => {
    same(generator.insert('foo', {bar: 'baz'}), 'INSERT INTO "foo" ("bar") VALUES ($1)', ['baz']);
    same(generator.select('foo', '*'), 'SELECT * FROM "foo"');
    same(generator.select(['foo', 'bar', 'baz']), 'SELECT * FROM "foo", "bar", "baz"');
  });

  await t.test('ON CONFLICT', () => {
    const insert = 'INSERT INTO "foo" ("bar") VALUES ($1) ON CONFLICT';
    same(generator.insert('foo', {bar: 'baz'}, {onConflict: sql`do nothing`}), `${insert} do nothing`, ['baz']);
    same(generator.insert('foo', {bar: 'baz'}, {onConflict: 'nothing'}), `${insert} DO NOTHING`, ['baz']);
    same(
      generator.insert('foo', {bar: 'baz'}, {onConflict: sql`do nothing`, returning: '*'}),
      `${insert} do nothing RETURNING *`,
      ['baz']
    );
    same(
      generator.insert('foo', {bar: 'baz'}, {onConflict: sql`(foo) do update set foo = ${'yada'}`}),
      `${insert} (foo) do update set foo = $2`,
      ['baz', 'yada']
    );
    same(
      generator.insert('foo', {bar: 'baz'}, {onConflict: ['foo', {foo: 'yada'}]}),
      `${insert} ("foo") DO UPDATE SET "foo" = $2`,
      ['baz', 'yada']
    );
    same(
      generator.insert('foo', {bar: 'baz'}, {onConflict: [['foo', 'bar'], {foo: 'yada'}]}),
      `${insert} ("foo", "bar") DO UPDATE SET "foo" = $2`,
      ['baz', 'yada']
    );
  });

  await t.test('Bulk insert', () => {
    same(
      generator.insert('foo', [
        {bar: 'baz', yada: 1},
        {bar: 'yada', yada: 2}
      ]),
      'INSERT INTO "foo" ("bar", "yada") VALUES ($1, $2), ($3, $4)',
      ['baz', 1, 'yada', 2]
    );
    same(
      generator.insert('foo', [{bar: 'baz'}, {yada: 2}]),
      'INSERT INTO "foo" ("bar", "yada") VALUES ($1, DEFAULT), (DEFAULT, $2)',
      ['baz', 2]
    );
    same(
      generator.insert('foo', [{bar: 'baz'}, {bar: 'yada'}], {onConflict: 'nothing', returning: 'id'}),
      'INSERT INTO "foo" ("bar") VALUES ($1), ($2) ON CONFLICT DO NOTHING RETURNING "id"',
      ['baz', 'yada']
    );
    same(
      generator.insert('foo', [{bar: [1, 2]}, {bar: {json: [3]}}, {bar: sql`now()`}]),
      'INSERT INTO "foo" ("bar") VALUES ($1), ($2), (now())',
      [[1, 2], {json: [3]}]
    );
    fails(() => generator.insert('foo', ['baz', {json: [1]}]), 'Rows to insert must all be objects');
    fails(() => generator.insert('foo', [{bar: 'baz'}, 'yada']), 'Rows to insert must all be objects');
  });

  await t.test('ON CONFLICT (unsupported value)', () => {
    fails(() => generator.insert('foo', {bar: 'baz'}, {onConflict: [[], []]}), 'onConflict target must not be empty');
    fails(
      () => generator.insert('foo', {bar: 'baz'}, {onConflict: {}}),
      'onConflict must be "nothing", an SQL statement or in the form [target, set]'
    );
  });

  await t.test('ORDER BY', () => {
    same(
      generator.select('foo', '*', {bar: 'baz'}, {orderBy: {desc: 'yada'}}),
      'SELECT * FROM "foo" WHERE "bar" = $1 ORDER BY "yada" DESC',
      ['baz']
    );
  });

  await t.test('LIMIT/OFFSET', () => {
    same(generator.select('foo', '*', null, {limit: 10, offset: 5}), 'SELECT * FROM "foo" LIMIT $1 OFFSET $2', [10, 5]);
  });

  await t.test('GROUP BY', () => {
    same(generator.select('foo', '*', null, {groupBy: sql`bar, baz`}), 'SELECT * FROM "foo" GROUP BY bar, baz');
    same(generator.select('foo', '*', null, {groupBy: ['bar', 'baz']}), 'SELECT * FROM "foo" GROUP BY "bar", "baz"');
  });

  await t.test('HAVING', () => {
    same(
      generator.select('foo', '*', null, {groupBy: ['bar'], having: {baz: 'yada'}}),
      'SELECT * FROM "foo" GROUP BY "bar" HAVING "baz" = $1',
      ['yada']
    );
    same(
      generator.select('foo', '*', {bar: {'>': 'baz'}}, {groupBy: ['bar'], having: {baz: {'<': 'bar'}}}),
      'SELECT * FROM "foo" WHERE "bar" > $1 GROUP BY "bar" HAVING "baz" < $2',
      ['baz', 'bar']
    );
  });

  await t.test('GROUP BY (unsupported value)', () => {
    fails(
      () => generator.select('foo', '*', null, {groupBy: {}}),
      'groupBy must be a non-empty array or an SQL statement'
    );
  });

  await t.test('FOR', () => {
    same(generator.select('foo', '*', null, {for: 'update'}), 'SELECT * FROM "foo" FOR UPDATE');
    same(
      generator.select('foo', '*', null, {for: sql`update skip locked`}),
      'SELECT * FROM "foo" FOR update skip locked'
    );
  });

  await t.test('FOR (unsupported value)', () => {
    const message = 'for must be "update" or an SQL statement';
    fails(() => generator.select('foo', '*', null, {for: 'update skip locked'}), message);
    fails(() => generator.select('foo', '*', null, {for: []}), message);
  });

  await t.test('AS', () => {
    same(generator.select('foo', ['bar', ['bar', 'baz'], 'yada']), 'SELECT "bar", "bar" AS "baz", "yada" FROM "foo"');
    same(
      generator.select('foo', ['bar', sql`extract(epoch from baz) as baz`, 'yada']),
      'SELECT "bar", extract(epoch from baz) as baz, "yada" FROM "foo"'
    );
    same(
      generator.select('foo', ['bar', sql`${'test'} as baz`, 'yada']),
      'SELECT "bar", $1 as baz, "yada" FROM "foo"',
      ['test']
    );
  });

  await t.test('AS (unsupported value)', () => {
    fails(() => generator.select('foo', [[]]), 'Field aliases must be in the form [name, alias]');
  });

  await t.test('JSON', () => {
    same(generator.update('foo', {bar: [1, 2, 3]}), 'UPDATE "foo" SET "bar" = $1', [[1, 2, 3]]);
    same(generator.select('foo', '*', {bar: {'=': {$value: [1, 2, 3]}}}), 'SELECT * FROM "foo" WHERE "bar" = $1', [
      [1, 2, 3]
    ]);
  });

  await t.test('JOIN', () => {
    same(
      generator.select(['foo', ['bar', 'foo_id', 'id']]),
      'SELECT * FROM "foo" JOIN "bar" ON ("bar"."foo_id" = "foo"."id")'
    );
    same(
      generator.select(['foo', ['bar', 'foo.id', 'bar.foo_id']]),
      'SELECT * FROM "foo" JOIN "bar" ON ("foo"."id" = "bar"."foo_id")'
    );
    same(
      generator.select(['foo', ['bar', 'foo.id', 'bar.foo_id', 'foo.id2', 'bar.foo_id2']]),
      'SELECT * FROM "foo" JOIN "bar" ON ("foo"."id" = "bar"."foo_id" AND "foo"."id2" = "bar"."foo_id2")'
    );
    same(
      generator.select(['foo', ['bar', 'foo_id', 'id'], ['baz', 'foo_id', 'id']]),
      'SELECT * FROM "foo" JOIN "bar" ON ("bar"."foo_id" = "foo"."id") JOIN "baz" ON ("baz"."foo_id" = "foo"."id")'
    );
    for (const type of ['left', 'right', 'inner']) {
      same(
        generator.select(['foo', [type, 'bar', 'foo_id', 'id']]),
        `SELECT * FROM "foo" ${type.toUpperCase()} JOIN "bar" ON ("bar"."foo_id" = "foo"."id")`
      );
    }
    same(
      generator.select(['foo', ['left', 'bar', 'foo_id', 'id', 'foo_id2', 'id2', 'foo_id3', 'id3']]),
      'SELECT * FROM "foo" LEFT JOIN "bar" ON ("bar"."foo_id" = "foo"."id" AND "bar"."foo_id2" = "foo"."id2"' +
        ' AND "bar"."foo_id3" = "foo"."id3")'
    );
  });

  await t.test('JOIN (unsupported value)', () => {
    fails(() => generator.select(['foo', []]), 'Joins must be in the form [table, column, column]');
  });
});
