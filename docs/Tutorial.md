# Generating SQL

Every way to generate SQL from data structures with [@mojojs/sql](https://github.com/mojolicious/sql.js), with
examples. All of them use the same generator, and show the statement above the call that generates it, followed by
the values for its placeholders if there are any.

```js
import {sql, SQLGenerator} from '@mojojs/sql';

const generator = new SQLGenerator();

// SELECT * FROM "users" WHERE ( "name" = $1 AND "age" = $2 )
// ['sri', 42]
generator.select('users', '*', {name: 'sri', age: 42});
```

## Statements and Values

`select`, `insert`, `update` and `delete` return a statement, the same kind the `sql` tagged template literal returns.
Values never become part of it, they are kept next to it, which is what makes it safe to use them no matter where
they come from. `toQuery` turns a statement into what database drivers expect.

```js
// {text: 'SELECT * FROM "users" WHERE "id" = $1', values: [23]}
const {text, values} = generator.select('users', '*', {id: 23}).toQuery();
```

With [node-postgres](https://node-postgres.com) the result can be passed on as it is.

```js
const result = await client.query(generator.select('users', '*', {id: 23}).toQuery());
```

For databases that do not have numbered placeholders there is the `placeholder` option.

```js
// SELECT * FROM "users" WHERE "id" = ?
// [23]
generator.select('users', '*', {id: 23}).toQuery({placeholder: '?'});
```

There is one rule that is good to know before everything else: **a string is a name or a value, and never SQL**. Names
are quoted, and values become placeholders. SQL that does not fit into a data structure is written with the tagged
template literal, and what that returns can be used in place of almost anything.

```js
// SELECT count(*) FROM "users" WHERE ( "created" > now() - interval '1 day' )
generator.select('users', sql`count(*)`, {created: sql`> now() - interval '1 day'`});
```

## SELECT

The first argument of `select` is the table, the second the fields, the third the conditions, and the fourth an
object with options. Only the table is required.

```js
// SELECT * FROM "users"
generator.select('users');
```

### Fields

Fields are an array of column names. A single name does not need an array, and `*` is all of them.

```js
// SELECT "id", "name" FROM "users"
generator.select('users', ['id', 'name']);

// SELECT "name" FROM "users"
generator.select('users', 'name');

// SELECT * FROM "users"
generator.select('users', '*');
```

A name with an alias is an array with two values.

```js
// SELECT "id", "name" AS "user_name" FROM "users"
generator.select('users', ['id', ['name', 'user_name']]);
```

Anything that is not a name is SQL, with or without values.

```js
// SELECT count(*), max(age) AS oldest FROM "users"
generator.select('users', [sql`count(*)`, sql`max(age) AS oldest`]);

// SELECT "id", age > $1 AS "adult" FROM "users"
// [18]
generator.select('users', ['id', [sql`age > ${18}`, 'adult']]);
```

### Tables

The table is a name or SQL.

```js
// SELECT "u"."name" FROM users AS u
generator.select(sql`users AS u`, ['u.name']);
```

More than one table goes into an array.

```js
// SELECT "users"."name", "roles"."name" FROM "users", "roles" WHERE "users"."role_id" = "roles"."id"
generator.select(['users', 'roles'], ['users.name', 'roles.name'], {'users.role_id': {ident: 'roles.id'}});
```

### Joins

A table can be followed by tables to join with. A join is an array with the name of the table, a column of that table
and the column of the first table it has to be equal to.

```js
// SELECT "users"."name", "posts"."title" FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id")
generator.select(['users', ['posts', 'user_id', 'id']], ['users.name', 'posts.title']);
```

The type of the join goes first.

```js
// SELECT * FROM "users" LEFT JOIN "posts" ON ("posts"."user_id" = "users"."id")
generator.select(['users', ['left', 'posts', 'user_id', 'id']]);

// SELECT * FROM "users" RIGHT OUTER JOIN "posts" ON ("posts"."user_id" = "users"."id")
generator.select(['users', ['right outer', 'posts', 'user_id', 'id']]);
```

There can be more pairs of columns, and more joins.

```js
// SELECT * FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id" AND "posts"."site" = "users"."site") LEFT
//   JOIN "roles" ON ("roles"."id" = "users"."role_id")
generator.select(['users', ['posts', 'user_id', 'id', 'site', 'site'], ['left', 'roles', 'id', 'role_id']]);
```

To join with a table other than the first, use columns that come with their table.

```js
// SELECT * FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id") LEFT JOIN "comments" ON
//   ("comments"."post_id" = "posts"."id")
generator.select(['users', ['posts', 'user_id', 'id'], ['left', 'comments', 'comments.post_id', 'posts.id']]);
```

Joins belong to the first table, so more tables follow them in the statement, wherever they are in the array.

```js
// SELECT * FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id"), "roles"
generator.select(['users', 'roles', ['posts', 'user_id', 'id']]);
```

## WHERE

Conditions are the same for all statements. They are an object with column names and values, combined with `AND`, in
the order they have in the object.

```js
// SELECT * FROM "users" WHERE ( "name" = $1 AND "active" = $2 )
// ['sri', true]
generator.select('users', '*', {name: 'sri', active: true});
```

### Values

A value that is `null` is `NULL`.

```js
// SELECT * FROM "users" WHERE "deleted" IS NULL
generator.select('users', '*', {deleted: null});
```

An array of values is a list of alternatives.

```js
// SELECT * FROM "users" WHERE ( "role" = $1 OR "role" = $2 )
// ['admin', 'editor']
generator.select('users', '*', {role: ['admin', 'editor']});
```

Everything that is not a plain object or an array is a value, and passed on as it is. What the database driver makes
of a `Date`, a `Buffer` or an instance of one of your classes is up to the driver.

```js
const date = new Date('2026-01-01');

// SELECT * FROM "users" WHERE "created" = $1
// [date]
generator.select('users', '*', {created: date});
```

### Operators

For anything but equality the value is an object with an operator and a value.

```js
// SELECT * FROM "users" WHERE "age" > $1
// [18]
generator.select('users', '*', {age: {'>': 18}});
```

More than one operator for a column means all of them.

```js
// SELECT * FROM "users" WHERE ( "age" >= $1 AND "age" < $2 )
// [18, 65]
generator.select('users', '*', {age: {'>=': 18, '<': 65}});
```

Any operator of your database will do, there is no list of them. An operator is made of symbols or of words, and
anything else, like quotes, parentheses or numbers, is refused. Operators that are made of words can be written in
camel case, with underscores or with spaces, in lower or upper case.

```js
// SELECT * FROM "users" WHERE ( "name" LIKE $1 AND "email" NOT LIKE $2 )
// ['sri%', '%@example.com']
generator.select('users', '*', {name: {like: 'sri%'}, email: {notLike: '%@example.com'}});

// SELECT * FROM "posts" WHERE ( "title" ~* $1 AND "tags" @> $2 AND "id" IS DISTINCT FROM $3 )
// ['^perl', '{mojo}', 5]
generator.select('posts', '*', {title: {'~*': '^perl'}, tags: {'@>': '{mojo}'}, id: {isDistinctFrom: 5}});

// SELECT * FROM "posts" WHERE ( "title" SIMILAR TO $1 AND "body" NOT ILIKE $2 )
// ['%(perl|js)%', '%spam%']
generator.select('posts', '*', {title: {similar_to: '%(perl|js)%'}, body: {'NOT ILIKE': '%spam%'}});
```

An operator with an array of values is tried with each of them, and one of them has to match.

```js
// SELECT * FROM "users" WHERE ( "name" LIKE $1 OR "name" LIKE $2 )
// ['sri%', 'jan%']
generator.select('users', '*', {name: {like: ['sri%', 'jan%']}});
```

For an operator that excludes, all of them have to, because with `OR` every row would match. Those are the operators
that start with `not` or `!`, and `<>` and `isDistinctFrom`.

```js
// SELECT * FROM "users" WHERE ( "name" NOT LIKE $1 AND "name" NOT LIKE $2 )
// ['sri%', 'jan%']
generator.select('users', '*', {name: {notLike: ['sri%', 'jan%']}});

// DELETE FROM "users" WHERE ( "id" != $1 AND "id" != $2 )
// [1, 2]
generator.delete('users', {id: {'!=': [1, 2]}});
```

And when one column needs conditions that do not fit into one object, because an operator is used twice or they are
alternatives, there are `and` and `or`.

```js
// SELECT * FROM "users" WHERE ( "name" LIKE $1 AND "name" LIKE $2 )
// ['s%', '%i']
generator.select('users', '*', {name: {and: [{like: 's%'}, {like: '%i'}]}});

// SELECT * FROM "users" WHERE ( "age" < $1 OR "age" > $2 )
// [18, 65]
generator.select('users', '*', {age: {or: {'<': 18, '>': 65}}});
```

### NULL

Comparing with `null` does what you mean for the operators that have an obvious meaning.

```js
// SELECT * FROM "users" WHERE ( "deleted" IS NOT NULL AND "banned" IS NULL )
generator.select('users', '*', {deleted: {'!=': null}, banned: {'=': null}});

// SELECT * FROM "users" WHERE ( "deleted" IS NULL AND "banned" IS NOT NULL )
generator.select('users', '*', {deleted: {is: null}, banned: {isNot: null}});
```

In a list of alternatives it is one of them.

```js
// SELECT * FROM "users" WHERE ( "role" = $1 OR "role" IS NULL )
// ['admin']
generator.select('users', '*', {role: ['admin', null]});
```

### IN

`in` and `notIn` take an array of values.

```js
// SELECT * FROM "users" WHERE ( "role" IN ( $1, $2 ) AND "id" NOT IN ( $3, $4, $5 ) )
// ['admin', 'editor', 1, 2, 3]
generator.select('users', '*', {role: {in: ['admin', 'editor']}, id: {notIn: [1, 2, 3]}});
```

An empty list is not a syntax error but a condition that is never true, or always true for `notIn`.

```js
// SELECT * FROM "users" WHERE 0=1
generator.select('users', '*', {role: {in: []}});

// SELECT * FROM "users" WHERE 1=1
generator.select('users', '*', {role: {notIn: []}});
```

A statement makes a subquery, and it does not matter if it was written or generated. Parentheses around it are
removed, the list has its own.

```js
// SELECT * FROM "users" WHERE "id" IN ( SELECT user_id FROM posts WHERE score > $1 )
// [100]
generator.select('users', '*', {id: {in: sql`SELECT user_id FROM posts WHERE score > ${100}`}});

// SELECT * FROM "users" WHERE "id" IN ( SELECT "user_id" FROM "posts" WHERE "published" = $1 )
// [true]
generator.select('users', '*', {id: {in: generator.select('posts', ['user_id'], {published: true})}});
```

### BETWEEN

`between` and `notBetween` take an array with two values.

```js
// SELECT * FROM "users" WHERE ( ( "age" BETWEEN $1 AND $2 ) AND ( "score" NOT BETWEEN $3 AND $4 ) )
// [18, 65, 0, 10]
generator.select('users', '*', {age: {between: [18, 65]}, score: {notBetween: [0, 10]}});

// SELECT * FROM "users" WHERE ( "created" BETWEEN ( now() - interval '1 day' ) AND ( now() ) )
generator.select('users', '*', {created: {between: [sql`now() - interval '1 day'`, sql`now()`]}});
```

### Other Columns

A string is always a value. To compare with another column use `ident`.

```js
// SELECT * FROM "users" WHERE ( "updated" > "created" AND "name" = "nickname" )
generator.select('users', '*', {updated: {'>': {$ident: 'created'}}, name: {ident: 'nickname'}});
```

And `value` is for a value that would be taken for something else, like an array for a column with an array type, an
object for one with JSON, or [data that could be anything](#security).

```js
// SELECT * FROM "users" WHERE "roles" = $1
// [['admin', 'editor']]
generator.select('users', '*', {roles: {value: ['admin', 'editor']}});

// SELECT * FROM "users" WHERE ( "roles" @> $1 AND "settings" @> $2 )
// [['admin'], {theme: 'dark'}]
generator.select('users', '*', {roles: {'@>': {$value: ['admin']}}, settings: {'@>': {$value: {theme: 'dark'}}}});
```

After a column the dollar sign of an operator is optional. In place of a value, or of a column, it is what tells the
operator from a column name.

### SQL

SQL in place of a value follows the column name.

```js
// SELECT * FROM "users" WHERE ( ( "created" > now() - interval '1 day' ) AND ( "age" BETWEEN $1 AND $2 ) )
// [18, 65]
generator.select('users', '*', {created: sql`> now() - interval '1 day'`, age: sql`BETWEEN ${18} AND ${65}`});
```

After an operator it is what the column is compared with, which is also how functions are called. It gets
parentheses, like all SQL that is combined with other conditions, so it always keeps its meaning.

```js
// SELECT * FROM "users" WHERE ( "created" > ( now() ) AND "name" = ( lower($1) ) AND "age" < ( $2 + $3 ) )
// ['SRI', 18, 3]
generator.select('users', '*',
  {created: {'>': sql`now()`}, name: {'=': sql`lower(${'SRI'})`}, age: {'<': sql`${18} + ${3}`}});
```

That makes a statement a subquery after every operator.

```js
// SELECT * FROM "users" WHERE "id" = ( SELECT max(user_id) FROM "posts" WHERE "published" = $1 )
// [true]
generator.select('users', '*', {id: {'=': generator.select('posts', sql`max(user_id)`, {published: true})}});
```

And in place of the conditions it is all of them.

```js
// SELECT * FROM "users" WHERE age > $1 AND NOT banned
// [18]
generator.select('users', '*', sql`age > ${18} AND NOT banned`);
```

### AND, OR and NOT

An array of conditions is combined with `OR`.

```js
// SELECT * FROM "users" WHERE ( "name" = $1 OR "email" = $2 )
// ['sri', 'sri@example.com']
generator.select('users', '*', [{name: 'sri'}, {email: 'sri@example.com'}]);
```

`$and` and `$or` say how to combine what follows them, an object or an array.

```js
// SELECT * FROM "users" WHERE ( "active" = $1 AND ( "role" = $2 OR "age" > $3 ) )
// [true, 'admin', 18]
generator.select('users', '*', {active: true, $or: [{role: 'admin'}, {age: {'>': 18}}]});

// SELECT * FROM "users" WHERE ( "role" = $1 OR "age" > $2 )
// ['admin', 18]
generator.select('users', '*', {$or: {role: 'admin', age: {'>': 18}}});

// SELECT * FROM "users" WHERE ( ( "role" = $1 AND "active" = $2 ) OR ( "role" = $3 AND "age" > $4 ) )
// ['admin', true, 'editor', 18]
generator.select('users', '*', [{role: 'admin', active: true}, {role: 'editor', age: {'>': 18}}]);

// SELECT * FROM "users" WHERE ( ( "name" = $1 OR "name" LIKE $2 ) AND ( "role" = $3 OR "age" > $4 ) )
// ['sri', 'jan%', 'admin', 18]
generator.select('users', '*', {$and: [[{name: 'sri'}, {name: {like: 'jan%'}}], [{role: 'admin'}, {age: {'>': 18}}]]});
```

`$not` negates conditions.

```js
// SELECT * FROM "users" WHERE (NOT ( "role" = $1 AND "active" = $2 ))
// ['admin', true]
generator.select('users', '*', {$not: {role: 'admin', active: true}});
```

A column that is a condition by itself is `$ident`.

```js
// SELECT * FROM "users" WHERE ( "active" AND (NOT "banned") )
generator.select('users', '*', {$ident: 'active', $not: {$ident: 'banned'}});
```

Parts that turn out to be empty disappear, so conditions can be built without special cases.

```js
const filter = {};
const roles = [];

// SELECT * FROM "users" WHERE ( "name" = $1 )
// ['sri']
generator.select('users', '*', {$and: roles, $or: filter, name: 'sri'});

// SELECT * FROM "users"
generator.select('users', '*', filter);
```

## ORDER BY

What to order by is the `orderBy` option, a column name or an array of them.

```js
// SELECT * FROM "users" ORDER BY "name"
generator.select('users', '*', null, {orderBy: 'name'});

// SELECT * FROM "users" WHERE "active" = $1 ORDER BY "role", "name"
// [true]
generator.select('users', '*', {active: true}, {orderBy: ['role', 'name']});
```

The direction is an object with `asc` or `desc`.

```js
// SELECT * FROM "users" ORDER BY "created" DESC
generator.select('users', '*', null, {orderBy: {desc: 'created'}});

// SELECT * FROM "users" ORDER BY "score" DESC, "age" DESC, "name" ASC, "id"
generator.select('users', '*', null, {orderBy: [{desc: ['score', 'age']}, {asc: 'name'}, 'id']});
```

For everything else there is SQL.

```js
// SELECT * FROM "users" ORDER BY created DESC NULLS LAST
generator.select('users', '*', null, {orderBy: sql`created DESC NULLS LAST`});

// SELECT * FROM "users" ORDER BY name = $1 DESC, "name"
// ['sri']
generator.select('users', '*', null, {orderBy: [sql`name = ${'sri'} DESC`, 'name']});
```

## More Options

Options that are `null` or `undefined` are not set, so they can be passed on from somewhere else without looking at
them first.

### LIMIT and OFFSET

`limit` and `offset` are values like all others.

```js
// SELECT * FROM "users" ORDER BY "id" LIMIT $1 OFFSET $2
// [10, 20]
generator.select('users', '*', null, {orderBy: 'id', limit: 10, offset: 20});
```

### GROUP BY and HAVING

`groupBy` takes an array of column names, or SQL.

```js
// SELECT "role", count(*) FROM "users" GROUP BY "role"
generator.select('users', ['role', sql`count(*)`], null, {groupBy: ['role']});

// SELECT extract(year FROM created), count(*) FROM "users" GROUP BY 1
generator.select('users', [sql`extract(year FROM created)`, sql`count(*)`], null, {groupBy: sql`1`});
```

`having` takes conditions, the same as [WHERE](#where).

```js
// SELECT "role" FROM "users" GROUP BY "role" HAVING count(*) > $1
// [5]
generator.select('users', ['role'], null, {groupBy: ['role'], having: sql`count(*) > ${5}`});
```

### FOR

`for` locks the rows that were selected. It takes `update`, or SQL for all other kinds of locks.

```js
// SELECT * FROM "jobs" WHERE "state" = $1 LIMIT $2 FOR UPDATE
// ['inactive', 1]
generator.select('jobs', '*', {state: 'inactive'}, {limit: 1, for: 'update'});

// SELECT * FROM "jobs" WHERE "state" = $1 LIMIT $2 FOR UPDATE SKIP LOCKED
// ['inactive', 1]
generator.select('jobs', '*', {state: 'inactive'}, {limit: 1, for: sql`UPDATE SKIP LOCKED`});
```

## INSERT

`insert` takes an object with column names and values. Columns are in the order they have in the object.

```js
// INSERT INTO "users" ("name", "email") VALUES ($1, $2)
// ['sri', 'sri@example.com']
generator.insert('users', {name: 'sri', email: 'sri@example.com'});
```

`null` is `NULL` and SQL is SQL.

```js
// INSERT INTO "users" ("name", "deleted", "created", "score") VALUES ($1, $2, now(), $3 * 2)
// ['sri', null, 21]
generator.insert('users', {name: 'sri', deleted: null, created: sql`now()`, score: sql`${21} * 2`});
```

Everything else is a value, whatever it looks like. Arrays and objects are passed on to the database driver as they
are, and the operators of conditions mean nothing here. That makes it safe to insert data that came from somewhere
else, as long as you choose the columns.

```js
// INSERT INTO "users" ("name", "roles", "settings") VALUES ($1, $2, $3)
// ['sri', ['admin', 'editor'], {$or: {theme: 'dark'}}]
generator.insert('users', {name: 'sri', roles: ['admin', 'editor'], settings: {$or: {theme: 'dark'}}});
```

And a statement in place of the values is the rest of the statement.

```js
// INSERT INTO "archive" SELECT * FROM "users" WHERE "active" = $1
// [false]
generator.insert('archive', generator.select('users', '*', {active: false}));
```

### Many Rows

An array of objects inserts many rows with one statement. Rows do not need to have the same columns, what is missing
gets the default value of the column.

```js
// INSERT INTO "users" ("name", "role", "age") VALUES ($1, $2, DEFAULT), ($3, DEFAULT, DEFAULT), ($4, DEFAULT, $5)
// ['sri', 'admin', 'jan', 'tom', 42]
generator.insert('users', [{name: 'sri', role: 'admin'}, {name: 'jan'}, {name: 'tom', age: 42}]);
```

### RETURNING

`returning` takes a column name, an array of them, or SQL.

```js
// INSERT INTO "users" ("name") VALUES ($1) RETURNING "id"
// ['sri']
generator.insert('users', {name: 'sri'}, {returning: 'id'});

// INSERT INTO "users" ("name") VALUES ($1) RETURNING "id", "created"
// ['sri']
generator.insert('users', {name: 'sri'}, {returning: ['id', 'created']});

// INSERT INTO "users" ("name") VALUES ($1) RETURNING id, lower(name) AS name
// ['sri']
generator.insert('users', {name: 'sri'}, {returning: sql`id, lower(name) AS name`});
```

### ON CONFLICT

`onConflict` says what to do with rows that already exist. `'nothing'` ignores them.

```js
// INSERT INTO "users" ("name", "email") VALUES ($1, $2) ON CONFLICT DO NOTHING
// ['sri', 'sri@example.com']
generator.insert('users', {name: 'sri', email: 'sri@example.com'}, {onConflict: 'nothing'});
```

An array with a column name, or an array of them, and an object with new values updates them.

```js
// INSERT INTO "users" ("name", "email") VALUES ($1, $2) ON CONFLICT ("email") DO UPDATE SET "name" = $3
// ['sri', 'sri@example.com', 'sri']
generator.insert('users', {name: 'sri', email: 'sri@example.com'}, {onConflict: ['email', {name: 'sri'}]});

// INSERT INTO "users" ("name", "site", "score") VALUES ($1, $2, $3) ON CONFLICT ("name", "site") DO UPDATE SET
//   "score" = users.score + EXCLUDED.score, "updated" = now()
// ['sri', 1, 5]
generator.insert('users', {name: 'sri', site: 1, score: 5},
  {onConflict: [['name', 'site'], {score: sql`users.score + EXCLUDED.score`, updated: sql`now()`}]});
```

And SQL does everything else.

```js
// INSERT INTO "users" ("name") VALUES ($1) ON CONFLICT (name) WHERE active DO NOTHING
// ['sri']
generator.insert('users', {name: 'sri'}, {onConflict: sql`(name) WHERE active DO NOTHING`});

// INSERT INTO "users" ("name") VALUES ($1) ON CONFLICT (name) DO UPDATE SET score = $2 RETURNING "id"
// ['sri', 5]
generator.insert('users', {name: 'sri'}, {onConflict: sql`(name) DO UPDATE SET score = ${5}`, returning: 'id'});
```

## UPDATE

`update` takes an object with the new values, and conditions.

```js
// UPDATE "users" SET "name" = $1, "active" = $2 WHERE "id" = $3
// ['sri', true, 23]
generator.update('users', {name: 'sri', active: true}, {id: 23});
```

Values are what they are for [INSERT](#insert).

```js
// UPDATE "users" SET "logins" = logins + 1, "seen" = now(), "deleted" = $1, "name" = lower($2) WHERE "id" = $3
// [null, 'SRI', 23]
generator.update('users', {logins: sql`logins + 1`, seen: sql`now()`, deleted: null, name: sql`lower(${'SRI'})`},
  {id: 23});
```

`returning` is the only option.

```js
// UPDATE "users" SET "active" = $1 WHERE "seen" < ( now() - interval '1 year' ) RETURNING "id"
// [false]
generator.update('users', {active: false}, {seen: {'<': sql`now() - interval '1 year'`}}, {returning: ['id']});
```

Without conditions all rows are updated.

```js
// UPDATE "users" SET "active" = $1
// [true]
generator.update('users', {active: true});
```

## DELETE

`delete` takes conditions, and `returning` as its only option.

```js
// DELETE FROM "users" WHERE "id" = $1
// [23]
generator.delete('users', {id: 23});

// DELETE FROM "users" WHERE ( "active" = $1 AND "role" NOT IN ( $2 ) ) RETURNING *
// [false, 'admin']
generator.delete('users', {active: false, role: {notIn: ['admin']}}, {returning: '*'});
```

Without conditions all rows are deleted.

```js
// DELETE FROM "users"
generator.delete('users');
```

## Arrays and JSON

An array or an object is a value in [INSERT](#insert) and [UPDATE](#update). node-postgres sends arrays as PostgreSQL
arrays and objects as JSON, other drivers have their own rules.

```js
// INSERT INTO "users" ("name", "roles", "settings") VALUES ($1, $2, $3)
// ['sri', ['admin', 'editor'], {theme: 'dark'}]
generator.insert('users', {name: 'sri', roles: ['admin', 'editor'], settings: {theme: 'dark'}});

// UPDATE "users" SET "roles" = $1 WHERE "id" = $2
// [['admin'], 23]
generator.update('users', {roles: ['admin']}, {id: 23});
```

In conditions an array is always a list of alternatives and an object a list of operators, and `value` makes them
values.

```js
// SELECT * FROM "users" WHERE "roles" @> $1
// [['admin']]
generator.select('users', '*', {roles: {'@>': {$value: ['admin']}}});
```

## Names

Names are quoted part by part, which allows for names that are reserved words or have characters that would need
quoting.

```js
// SELECT "id", "users"."order", "first name" AS "name" FROM "public"."users" WHERE "users"."group" = $1
// ['admin']
generator.select('public.users', ['id', 'users.order', ['first name', 'name']], {'users.group': 'admin'});
```

Quote characters in names are escaped, and `*` is never quoted.

```js
// SELECT "users".* FROM "odd""name"
generator.select('odd"name', ['users.*']);
```

SQL is not touched, there you quote what needs to be quoted yourself.

```js
// SELECT id, "order" FROM "users" WHERE ( "group" = "role" ) ORDER BY "order" DESC
generator.select('users', sql`id, "order"`, {group: sql`= "role"`}, {orderBy: sql`"order" DESC`});
```

## Bigger Statements

Generated statements can be part of other statements, and they bring their values along. The placeholders are numbered
when the whole statement is turned into a query, so it does not matter how many values came before.

```js
const admins = generator.select('admins', ['user_id'], {active: true});

// SELECT * FROM "users" WHERE ( "age" > $1 AND "id" IN ( SELECT "user_id" FROM "admins" WHERE "active" = $2 ) )
// [18, true]
generator.select('users', '*', {age: {'>': 18}, id: {in: admins}});

// DELETE FROM "sessions" WHERE "user_id" NOT IN ( SELECT "user_id" FROM "admins" WHERE "active" = $1 )
// [true]
generator.delete('sessions', {user_id: {notIn: admins}});
```

Fields and tables are SQL as it was written, so a subquery brings its own parentheses there.

```js
const posts = generator.select('posts', sql`count(*)`, {'posts.user_id': {ident: 'users.id'}});

// SELECT "name", (SELECT count(*) FROM "posts" WHERE "posts"."user_id" = "users"."id") AS "posts" FROM "users"
generator.select('users', ['name', [sql`(${posts})`, 'posts']]);
```

The same is true for the tagged template literal, which takes care of everything a generator is too simple for.

```js
const recent = generator.select('posts', '*', {created: {'>': '2026-01-01'}});

// WITH recent AS (SELECT * FROM "posts" WHERE "created" > $1) SELECT user_id, count(*) FROM recent WHERE score > $2
//   GROUP BY user_id
// ['2026-01-01', 5]
sql`WITH recent AS (${recent}) SELECT user_id, count(*) FROM recent WHERE score > ${5} GROUP BY user_id`;

const names = generator.select('users', ['name'], {active: true});
const more = generator.select('admins', ['name'], {active: true});

// SELECT "name" FROM "users" WHERE "active" = $1 UNION SELECT "name" FROM "admins" WHERE "active" = $2
// [true, true]
sql`${names} UNION ${more}`;
```

## null and undefined

`null` is `NULL` everywhere. `undefined` is not a value, it means that something is not there. For an argument or an
option that is the same as leaving it out.

```js
// SELECT * FROM "users" LIMIT $1
// [10]
generator.select('users', undefined, undefined, {limit: 10, offset: undefined});
```

For a condition or a value it is an exception, because there is no good guess. A condition that quietly becomes
`IS NULL`, or disappears, selects or deletes the wrong rows.

```js
const params = {};

// Error: Undefined is not supported as a condition or value, use null for NULL
generator.delete('users', {id: params.id});
```

## When Something Is Wrong

A statement that cannot be generated is an exception that says what is wrong with it. Nothing is generated for half
of the input, and nothing is guessed.

```js
// Error: Column "name" has an empty object for a condition
generator.select('users', '*', {name: {}});

// Error: Unknown operator "$lower"
generator.select('users', '*', {$lower: 'name'});

// Error: Unknown option "order"
generator.select('users', '*', null, {order: 'name'});

// Error: Operator ">" does not support null
generator.select('users', '*', {age: {'>': null}});

// Error: Conditions must be objects, arrays or SQL statements
generator.select('users', '*', 'id = 23');
```

## Security

Values always become placeholders, never part of the statement. In [INSERT](#insert) and [UPDATE](#update) that
includes arrays and objects, so no data can turn into SQL there. What ends up in the statement is:

- SQL, which is everything made with `sql` and `sqlUnsafe`. No string ever is.
- Names of tables and columns. They are quoted, and quote characters in them are escaped.
- Operators. They are made of symbols like `>=` or of words like `not like`, and refused if they contain anything else
  or are longer than 64 characters. So an operator never brings SQL of its own along, but whoever chooses it still
  chooses what the condition means.

Conditions are safe to use with values from anywhere, but not with whole objects. Whoever sends you `{"!=": ""}` in
place of a password gets to choose the operator, so make sure that what comes from a request is a string or a number
before it becomes a condition.

```js
const body = JSON.parse('{"name": "sri", "password": {"!=": ""}}');

// SELECT * FROM "users" WHERE ( "name" = $1 AND "password" != $2 )
// ['sri', '']
generator.select('users', '*', {name: body.name, password: body.password});

// SELECT * FROM "users" WHERE ( "name" = $1 AND "password" = $2 )
// ['sri', '[object Object]']
generator.select('users', '*', {name: String(body.name), password: String(body.password)});
```

Or use `$value`, which makes a value of everything, also after an operator and in the lists of `in` and `between`.

```js
// SELECT * FROM "users" WHERE "id" = $1
// [{'>': 0}]
generator.select('users', '*', {id: {$value: {'>': 0}}});
```

Data structures can be nested 100 levels deep, which circular structures exceed, and a statement can have 65535
values, which is what PostgreSQL takes. Data that uses the same array or object in many places is neither deep nor
large, but can ask for a statement of any size, so one that takes more than 16 million steps to walk is too large.
Names count with their length where they have to be looked at again and again, like for every row of an
[INSERT](#many-rows). All three are an exception.

## Generator Options

A generator takes options, for everything a database or a project wants to be different. It has no state, so one of
them is enough for all statements that want the same options.

```js
const backticks = new SQLGenerator({quoteChar: '`'});

// SELECT `id` FROM `users` WHERE `name` = $1
// ['sri']
backticks.select('users', ['id'], {name: 'sri'});
```

Options that are `null` or `undefined` are not set, and an option that is not known is an exception.

### quoteChar and escapeChar

`quoteChar` is the character names are quoted with, `"` if there is none, or a backtick. An array with square
brackets is for names that open and close differently.

```js
const brackets = new SQLGenerator({quoteChar: ['[', ']']});

// SELECT [users].[name] FROM [users]
brackets.select('users', ['users.name']);
```

A quote character inside of a name is escaped with itself, which is what SQL wants, and MySQL too. `escapeChar` is
for a database that wants a backslash instead.

```js
const escaped = new SQLGenerator({quoteChar: '`', escapeChar: '\\'});

// SELECT `odd\`name` FROM `users`
escaped.select('users', ['odd`name']);
```

There is no way to turn quoting off.

### nameSep

`nameSep` is what separates the parts of a name, and that is a dot. With an empty string names are not taken apart,
for columns that have a dot in their name.

```js
const whole = new SQLGenerator({nameSep: ''});

// SELECT "first.name" FROM "users"
whole.select('users', ['first.name']);
```

### dialect

`dialect` is the database to write SQL for, `pg` for PostgreSQL if there is none, or `sqlite`. It changes how
something is written, never whether it is allowed, and so far the only difference is that SQLite has no `OFFSET`
without a `LIMIT`.

```js
const sqlite = new SQLGenerator({dialect: 'sqlite'});

// SELECT * FROM "users" LIMIT -1 OFFSET $1
// [20]
sqlite.select('users', '*', null, {offset: 20});
```

### cmp

`cmp` is the operator for a value that comes without one, `=` if there is none.

```js
const like = new SQLGenerator({cmp: 'like'});

// SELECT * FROM "users" WHERE ( "name" LIKE $1 AND "age" > $2 )
// ['sri%', 18]
like.select('users', '*', {name: 'sri%', age: {'>': 18}});
```

### logic

`logic` is how the conditions in an array are combined, and the values in an array too. That is `or` if there is
none, or `and`. What `$and` and `$or` combine is not changed by it.

```js
const all = new SQLGenerator({logic: 'and'});

// SELECT * FROM "users" WHERE ( "name" LIKE $1 AND "name" LIKE $2 )
// ['s%', '%i']
all.select('users', '*', [{name: {like: 's%'}}, {name: {like: '%i'}}]);
```

### sqlTrue and sqlFalse

`sqlTrue` and `sqlFalse` are the SQL for a condition that is always true and for one that never is, which is what
empty lists turn into. They are `1=1` and `0=1` if there are none.

```js
const bool = new SQLGenerator({sqlTrue: sql`TRUE`, sqlFalse: sql`FALSE`});

// SELECT * FROM "users" WHERE ( FALSE AND TRUE )
bool.select('users', '*', {role: {in: []}, id: {notIn: []}});
```

## Other Databases

Without [options](#generator-options) the SQL is what PostgreSQL wants. Its `"` for names is understood by SQLite too,
and by MySQL in its `ANSI_QUOTES` mode or with `quoteChar`. Most of the rest is standard SQL, and what is not is
generated anyway, it is the database that says if it does not have `RETURNING` or `ON CONFLICT`. Placeholders are not
part of a statement, they are chosen when it is turned into a query.

```js
const mysql = new SQLGenerator({quoteChar: '`'});

// SELECT `id` FROM `users` WHERE `name` = ? LIMIT ?
// ['sri', 1]
mysql.select('users', ['id'], {name: 'sri'}, {limit: 1}).toQuery({placeholder: '?'});
```

## Coming from SQL::Abstract

The notation is the one [Mojo::Pg](https://metacpan.org/pod/Mojo::Pg) users know from
[SQL::Abstract::Pg](https://metacpan.org/pod/SQL::Abstract::Pg), with a few changes that make it fit JavaScript.

| Perl                                    | JavaScript                                      |
|-----------------------------------------|-------------------------------------------------|
| `SQL::Abstract::Pg->new`                | `new SQLGenerator()`                            |
| `undef`                                 | `null`                                          |
| `\'now()'`                              | `` sql`now()` ``                                |
| `\['lower(?)', $name]`                  | `` sql`lower(${name})` ``                       |
| `{-or => [...]}`, `{-not => {...}}`     | `{$or: [...]}`, `{$not: {...}}`                 |
| `{-in => [...]}`, `{-not_like => $x}`   | `{in: [...]}`, `{notLike: x}`                   |
| `{-ident => 'name'}`                    | `{$ident: 'name'}`                              |
| `{-lower => $name}`                     | `` sql`lower(${name})` ``                       |
| `{-bool => 'active'}`                   | `{$ident: 'active'}`                            |
| `{-json => $data}`                      | `data`                                          |
| `[name => 'sri', name => 'jan']`        | `[{name: 'sri'}, {name: 'jan'}]`                |
| `{age => [-and => {'>' => 1}, ...]}`    | `{age: {and: [{'>': 1}, ...]}}`                 |
| `order_by`, `group_by`, `on_conflict`   | `orderBy`, `groupBy`, `onConflict`              |
| `{-desc => 'name'}`                     | `{desc: 'name'}`                                |
| `[-left => 'posts', user_id => 'id']`   | `['left', 'posts', 'user_id', 'id']`            |
| `'count(*)'` as fields                  | `` sql`count(*)` ``                             |
| `quote_char`, `name_sep`, `sqltrue`     | `quoteChar`, `nameSep`, `sqlTrue`               |
| `dialect => 'SQLite'`                   | `dialect: 'sqlite'`                             |
| `sqltrue => 'TRUE'`                     | `` sqlTrue: sql`TRUE` ``                        |

Apart from the notation the generator does what the original does, and the tests of the original are run against it.
These are the exceptions, each with its reason:

- Columns are in the order they have in the object and not sorted, because objects have an order in JavaScript.
- Names are always quoted, with `"` and parts separated by a dot unless the [options](#generator-options) say
  otherwise, so quoting cannot be turned off by accident. The options `case`, `bindtype` and `array_datatypes` are not
  there, and arrays in `insert` and `update` are always values.
- There is one space between clauses where the original has two.
- What to order by is always the `orderBy` option and never the fourth argument itself, which is an object already.
- Keys never call functions, so there is no `-lower`, `-bool` or `-nest`, and a key that comes from somewhere else
  cannot choose one. A string in a list of values is never an operator either.
- There is no `-json`. Objects are values, and encoding them is up to the database driver.
- An operator that excludes, like `!=` or `notLike`, has to match all values of an array, and not one of them, which
  would always be true.
- SQL that is combined with other conditions gets parentheses, so an `OR` in it does not reach what is around it.
- `ON CONFLICT DO NOTHING` is `onConflict: 'nothing'`, because `null` is an option that is not set.
- Names are strings. A number is not a name, and an empty string is not the same as leaving something out, there are
  `null` and `undefined` for that.
- Rows to insert are objects. Objects are values too, so a list of values without columns could not be told from a
  list of rows. There are no `where` and `values` methods.
- An operator is a word or made of symbols, so a key cannot carry SQL.
- Joins follow the first table also when there are more tables, since that is the table they are joined with.
