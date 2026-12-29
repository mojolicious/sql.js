import assert from 'node:assert/strict';
import test from 'node:test';
import {sql, sqlUnsafe, Statement} from '../src/sql.ts';

test('SQL', async t => {
  await t.test('Statement', async t => {
    assert.deepEqual(Statement.sql`SELECT 1`.toQuery(), {text: 'SELECT 1', values: []});
    assert.deepEqual(Statement.sql`SELECT 1;`.toQuery(), {text: 'SELECT 1;', values: []});
    assert.deepEqual(Statement.sql`SELECT ${1};`.toQuery(), {text: 'SELECT $1;', values: [1]});
    assert.deepEqual(Statement.sql`SELECT ${1}, ${'2'}, ${[3]};`.toQuery(), {
      text: 'SELECT $1, $2, $3;',
      values: [1, '2', [3]]
    });

    const partial = Statement.sql`AND two = ${'Two'} AND three = ${3}`;
    assert.deepEqual(Statement.sql`SELECT * FROM foo WHERE one = ${'One'} ${partial}`.toQuery(), {
      text: 'SELECT * FROM foo WHERE one = $1 AND two = $2 AND three = $3',
      values: ['One', 'Two', 3]
    });
    assert.deepEqual(
      Statement.sql`SELECT * FROM foo WHERE one = ${'One'} ${partial} ${partial} AND four = ${4}`.toQuery(),
      {
        text: 'SELECT * FROM foo WHERE one = $1 AND two = $2 AND three = $3 AND two = $4 AND three = $5 AND four = $6',
        values: ['One', 'Two', 3, 'Two', 3, 4]
      }
    );

    const empty = Statement.sql``;
    assert.deepEqual(Statement.sql`SELECT 1 ${empty}`.toQuery(), {text: 'SELECT 1 ', values: []});

    await t.test('From unsafe string', () => {
      const unsafe = Statement.sqlUnsafe`FROM bar WHERE ${'baz'} = '${'yada'}'`;
      assert.deepEqual(Statement.sql`SELECT * ${unsafe} ORDER BY id`.toQuery(), {
        text: "SELECT * FROM bar WHERE baz = 'yada' ORDER BY id",
        values: []
      });
    });
  });

  await t.test('Functions', async t => {
    assert.deepEqual(sql`SELECT 1`.toQuery(), {text: 'SELECT 1', values: []});
    assert.deepEqual(sql`SELECT 1;`.toQuery(), {text: 'SELECT 1;', values: []});
    assert.deepEqual(sql`SELECT ${1};`.toQuery(), {text: 'SELECT $1;', values: [1]});
    assert.deepEqual(sql`SELECT ${1}, ${'2'}, ${[3]};`.toQuery(), {text: 'SELECT $1, $2, $3;', values: [1, '2', [3]]});

    const partial = sql`AND two = ${'Two'} AND three = ${3}`;
    assert.deepEqual(sql`SELECT * FROM foo WHERE one = ${'One'} ${partial}`.toQuery(), {
      text: 'SELECT * FROM foo WHERE one = $1 AND two = $2 AND three = $3',
      values: ['One', 'Two', 3]
    });
    assert.deepEqual(sql`SELECT * FROM foo WHERE one = ${'One'} ${partial} ${partial} AND four = ${4}`.toQuery(), {
      text: 'SELECT * FROM foo WHERE one = $1 AND two = $2 AND three = $3 AND two = $4 AND three = $5 AND four = $6',
      values: ['One', 'Two', 3, 'Two', 3, 4]
    });

    const empty = sql``;
    assert.deepEqual(sql`SELECT 1 ${empty}`.toQuery(), {text: 'SELECT 1 ', values: []});

    await t.test('From unsafe string', () => {
      const unsafe = sqlUnsafe`FROM bar WHERE ${'baz'} = '${'yada'}'`;
      assert.deepEqual(sql`SELECT * ${unsafe} ORDER BY id`.toQuery(), {
        text: "SELECT * FROM bar WHERE baz = 'yada' ORDER BY id",
        values: []
      });
    });
  });

  await t.test('Custom placeholder', () => {
    assert.deepEqual(sql`SELECT 1`.toQuery({placeholder: '?'}), {text: 'SELECT 1', values: []});
    assert.deepEqual(sql`SELECT ${1};`.toQuery({placeholder: '?'}), {text: 'SELECT ?;', values: [1]});
    assert.deepEqual(sql`SELECT ${1}, ${'2'}, ${[3]};`.toQuery({placeholder: '?'}), {
      text: 'SELECT ?, ?, ?;',
      values: [1, '2', [3]]
    });

    const partial = sql`AND two = ${'Two'} AND three = ${3}`;
    assert.deepEqual(sql`SELECT * FROM foo WHERE one = ${'One'} ${partial}`.toQuery({placeholder: '?'}), {
      text: 'SELECT * FROM foo WHERE one = ? AND two = ? AND three = ?',
      values: ['One', 'Two', 3]
    });
    assert.deepEqual(
      sql`SELECT * FROM foo WHERE one = ${'One'} ${partial} ${partial} AND four = ${4}`.toQuery({placeholder: '?'}),
      {
        text: 'SELECT * FROM foo WHERE one = ? AND two = ? AND three = ? AND two = ? AND three = ? AND four = ?',
        values: ['One', 'Two', 3, 'Two', 3, 4]
      }
    );
  });
});
