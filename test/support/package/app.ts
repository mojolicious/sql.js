import assert from 'node:assert/strict';
import {sql, SQLGenerator, type Statement} from '@mojojs/sql';

const statement: Statement = sql`SELECT * FROM users WHERE name = ${'TypeScript'}`;
assert.equal(statement.toQuery().text, 'SELECT * FROM users WHERE name = $1');

const generated: Statement = new SQLGenerator().select('users', ['id'], {name: 'TypeScript'}, {limit: 1});
assert.equal(generated.toQuery().text, 'SELECT "id" FROM "users" WHERE "name" = $1 LIMIT $2');

const sqlite: SQLGenerator = new SQLGenerator({dialect: 'sqlite', quoteChar: ['[', ']'], sqlTrue: sql`TRUE`});
const paged: Statement = sqlite.select('users', ['id'], null, {offset: 20});
assert.equal(paged.toQuery().text, 'SELECT [id] FROM [users] LIMIT -1 OFFSET $1');

console.log('TypeScript consumer works');
