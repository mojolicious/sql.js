<p align="center">
  <a href="https://mojolicious.github.io/mojo.js/">
    <img src="https://github.com/mojolicious/mojo.js/blob/main/docs/images/logo.png?raw=true" style="margin: 0 auto;">
  </a>
</p>

[![](https://github.com/mojolicious/sql.js/workflows/test/badge.svg)](https://github.com/mojolicious/sql.js/actions)
[![Coverage Status](https://coveralls.io/repos/github/mojolicious/sql.js/badge.svg?branch=main)](https://coveralls.io/github/mojolicious/sql.js?branch=main)
[![npm](https://img.shields.io/npm/v/@mojojs/sql.svg)](https://www.npmjs.com/package/@mojojs/sql)

Safely generate and compose SQL statements with tagged template literals. Written in TypeScript.

```js
import {sql} from '@mojojs/sql';

// {text: 'SELECT * FROM users WHERE name = $1', values: ['sebastian']}
const {text, values} = sql`SELECT * FROM users WHERE name = ${'sebastian'}`.toQuery();
```

To prevent SQL injection attacks, all interpolated values become placeholders in the generated query. Partial
statements can even be used recursively to build more complex queries.

```js
const role = 'admin';
const partialQuery = sql`AND role = ${role}`;
const name = 'root';

// {text: 'SELECT * FROM users WHERE name = $1 AND role = $2', values: ['root', 'admin']}
const {text, values} = sql`SELECT * FROM users WHERE name = ${name} ${partialQuery}`.toQuery();
```

Make partial statements optional to dynamically generate `WHERE` clauses.

```js
const optionalPart = foo === true ? sql`AND foo IS NOT NULL` : sql``;
const {text, values} = sql`SELECT * FROM users WHERE name = ${'sebastian'} ${optionalPart}`.toQuery();
```

And if you need a little more control over the generated SQL query, you can of course also bypass safety features with
the tagged template literal `sqlUnsafe`. But make sure to handle unsafe values yourself with appropriate escaping
functions for your database. For PostgreSQL there are `escapeLiteral` and `escapeIdentifier` functions included with
this package.

```js
import {sql, sqlUnsafe, escapeLiteral} from '@mojojs/sql';

const role = 'role = ' + escapeLiteral('power user');
const partialQuery = sqlUnsafe`AND ${role}`;
const name = 'root';

// {text: "SELECT * FROM users WHERE name = $1 AND role = 'power user'", values: ['root']}
const {text, values} = sql`SELECT * FROM users WHERE name = ${name} ${partialQuery}`.toQuery();
```

For databases that do not support numbered placeholders like `$1` and `$2`, you can set a custom character with the
`placeholder` option.

```js
// {text: 'SELECT * FROM users WHERE name = ?', values: ['root']}
const {text, values} = sql`SELECT * FROM users WHERE name = ${'root'}`.toQuery({placeholder: '?'});
```

## Generating Statements

Common statements can also be generated from data structures, with the `select`, `insert`, `update` and `delete`
methods of a generator. They return the same kind of statement the tagged template literal does.

```js
import {sql, SQLGenerator} from '@mojojs/sql';

const generator = new SQLGenerator();

// {text: 'SELECT * FROM "users" WHERE "name" = $1', values: ['sebastian']}
const {text, values} = generator.select('users', '*', {name: 'sebastian'}).toQuery();
```

Objects are conditions, arrays are alternatives, and for anything but equality there are operators.

```js
// SELECT "id", "name" FROM "users" WHERE ( "active" = $1 AND "role" IN ( $2, $3 ) AND "age" >= $4 ) ORDER BY "name"
//   DESC LIMIT $5
// [true, 'admin', 'editor', 18, 10]
generator.select('users', ['id', 'name'], {active: true, role: {in: ['admin', 'editor']}, age: {'>=': 18}},
  {orderBy: {desc: 'name'}, limit: 10});

// INSERT INTO "users" ("name", "email") VALUES ($1, $2) ON CONFLICT ("email") DO UPDATE SET "name" = $3 RETURNING "id"
// ['sri', 'sri@example.com', 'sri']
generator.insert('users', {name: 'sri', email: 'sri@example.com'},
  {onConflict: ['email', {name: 'sri'}], returning: 'id'});

// UPDATE "users" SET "name" = $1 WHERE "id" = $2
// ['sri', 23]
generator.update('users', {name: 'sri'}, {id: 23});

// DELETE FROM "users" WHERE "id" = $1
// [23]
generator.delete('users', {id: 23});
```

Strings are names or values, and never SQL. Names are quoted, and values become placeholders. Whatever does not fit
into a data structure is a statement of its own, and those can be used in place of almost anything.

```js
// UPDATE "users" SET "logins" = logins + 1, "name" = lower($1) WHERE ( "seen" < now() - interval '1 day' )
// ['SRI']
generator.update('users', {logins: sql`logins + 1`, name: sql`lower(${'SRI'})`},
  {seen: sql`< now() - interval '1 day'`});

// SELECT count(*) FROM "users" WHERE "id" IN ( SELECT "user_id" FROM "posts" WHERE "published" = $1 )
// [true]
generator.select('users', sql`count(*)`, {id: {in: generator.select('posts', ['user_id'], {published: true})}});
```

For other databases, and other preferences, a generator takes options.

```js
const sqlite = new SQLGenerator({dialect: 'sqlite', quoteChar: '`'});

// SELECT `id` FROM `users` WHERE `name` = $1 LIMIT -1 OFFSET $2
// ['sri', 20]
sqlite.select('users', ['id'], {name: 'sri'}, {offset: 20});
```

The [tutorial](https://github.com/mojolicious/sql.js/blob/main/docs/Tutorial.md) shows everything that can be generated.

## Installation

All you need is Node.js 22.19.0 (or newer).

```
$ npm install @mojojs/sql
```

## Development

To make a release, add a `CHANGELOG.md` entry, set the version in `package.json`, commit, then push the tag `vX.Y.Z`.
GitHub Actions will publish the package to npm.

## Support

If you have any questions the documentation might not yet answer, don't hesitate to ask in the
[Forum](https://github.com/mojolicious/mojo.js/discussions), on [Matrix](https://matrix.to/#/#mojo:matrix.org), or
[IRC](https://web.libera.chat/#mojo).

## Thanks

To Nathan Wiger, Matt S Trout and everyone else who made [SQL::Abstract](https://metacpan.org/pod/SQL::Abstract). The
idea, the notation and the behavior of the statement generator are theirs. It is a port of
[SQL::Abstract::XS](https://github.com/mojolicious/sql-abstract-xs), which was written by following their code, and
includes the PostgreSQL features of [SQL::Abstract::Pg](https://metacpan.org/pod/SQL::Abstract::Pg).

## License

Copyright (C) 2022-2026, Sebastian Riedel.

This program is free software, you can redistribute it and/or modify it under the same terms as Perl itself. That is
either the GNU General Public License, version 1 or later, or the Artistic License, see [LICENSE](LICENSE).

The statement generator follows the code of SQL::Abstract, which is copyright (C) 2001-2026 by Nathan Wiger and the
SQL::Abstract contributors, and available under the same terms.
