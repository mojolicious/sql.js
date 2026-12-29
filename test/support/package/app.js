import assert from 'node:assert/strict';
import {sql, SQLGenerator} from '@mojojs/sql';

assert.deepEqual(sql`SELECT * FROM users WHERE name = ${'JavaScript'}`.toQuery(), {
  text: 'SELECT * FROM users WHERE name = $1',
  values: ['JavaScript']
});
assert.deepEqual(new SQLGenerator().delete('users', {name: 'JavaScript'}).toQuery(), {
  text: 'DELETE FROM "users" WHERE "name" = $1',
  values: ['JavaScript']
});
assert.deepEqual(new SQLGenerator({quoteChar: '`'}).select('users', ['id'], {name: 'JavaScript'}).toQuery(), {
  text: 'SELECT `id` FROM `users` WHERE `name` = $1',
  values: ['JavaScript']
});

console.log('JavaScript consumer works');
