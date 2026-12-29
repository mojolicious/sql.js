import assert from 'node:assert/strict';
import {sql, type Statement} from '@mojojs/sql';

const statement: Statement = sql`SELECT * FROM users WHERE name = ${'TypeScript'}`;
assert.equal(statement.toQuery().text, 'SELECT * FROM users WHERE name = $1');

const generated: Statement = sql.select('users', ['id'], {name: 'TypeScript'}, {limit: 1});
assert.equal(generated.toQuery().text, 'SELECT "id" FROM "users" WHERE "name" = $1 LIMIT $2');

console.log('TypeScript consumer works');
