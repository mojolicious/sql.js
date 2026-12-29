import assert from 'node:assert/strict';
import test from 'node:test';
import {sql, sqlUnsafe, SQLGenerator, Statement} from '../src/sql.ts';

test('Generator', async t => {
  const generator = new SQLGenerator();

  await t.test('Select', async t => {
    assert.ok(generator.select('users') instanceof Statement);
    assert.deepEqual(generator.select('users').toQuery(), {text: 'SELECT * FROM "users"', values: []});
    assert.deepEqual(generator.select('users', '*', {id: 23}).toQuery(), {
      text: 'SELECT * FROM "users" WHERE "id" = $1',
      values: [23]
    });

    await t.test('Fields', () => {
      assert.equal(generator.select('users', ['id', 'name']).toString(), 'SELECT "id", "name" FROM "users"');
      assert.equal(generator.select('users', 'id').toString(), 'SELECT "id" FROM "users"');
      assert.equal(generator.select('users', null).toString(), 'SELECT * FROM "users"');
      assert.equal(generator.select('users', ['users.*', '*']).toString(), 'SELECT "users".*, * FROM "users"');
      assert.equal(
        generator.select('users', ['id', ['name', 'user_name']]).toString(),
        'SELECT "id", "name" AS "user_name" FROM "users"'
      );
      assert.equal(generator.select('users', sql`count(*)`).toString(), 'SELECT count(*) FROM "users"');
      assert.equal(
        generator.select('users', [sql`count(*)`, sql`max(age) AS oldest`]).toString(),
        'SELECT count(*), max(age) AS oldest FROM "users"'
      );
      assert.equal(
        generator.select('users', [[sql`count(*)`, 'total']]).toString(),
        'SELECT count(*) AS "total" FROM "users"'
      );
      assert.deepEqual(
        generator.select('users', [[sql`(${generator.select('posts', sql`count(*)`, {id: 1})})`, 'posts']]).toQuery(),
        {
          text: 'SELECT (SELECT count(*) FROM "posts" WHERE "id" = $1) AS "posts" FROM "users"',
          values: [1]
        }
      );
      assert.deepEqual(generator.select('users', ['id', sql`age > ${18} AS adult`]).toQuery(), {
        text: 'SELECT "id", age > $1 AS adult FROM "users"',
        values: [18]
      });
    });

    await t.test('Tables', () => {
      assert.equal(generator.select(sql`users AS u`, ['u.name']).toString(), 'SELECT "u"."name" FROM users AS u');
      assert.equal(
        generator
          .select(['users', 'roles'], ['users.name', 'roles.name'], {'users.role_id': {ident: 'roles.id'}})
          .toString(),
        'SELECT "users"."name", "roles"."name" FROM "users", "roles" WHERE "users"."role_id" = "roles"."id"'
      );
    });

    await t.test('Joins', () => {
      assert.equal(
        generator.select(['users', 'roles', ['posts', 'user_id', 'id']]).toString(),
        'SELECT * FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id"), "roles"'
      );
      assert.deepEqual(
        generator.select(['users', sql`(SELECT ${1}) AS one`, ['posts', 'user_id', 'id']], sql`${2}`).toQuery(),
        {
          text: 'SELECT $1 FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id"), (SELECT $2) AS one',
          values: [2, 1]
        }
      );
      assert.equal(
        generator.select(['users', ['posts', 'user_id', 'id']], ['users.name', 'posts.title']).toString(),
        'SELECT "users"."name", "posts"."title" FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id")'
      );
      assert.equal(
        generator.select(['users', ['left', 'posts', 'user_id', 'id']]).toString(),
        'SELECT * FROM "users" LEFT JOIN "posts" ON ("posts"."user_id" = "users"."id")'
      );
      assert.equal(
        generator.select(['users', ['right outer', 'posts', 'user_id', 'id']]).toString(),
        'SELECT * FROM "users" RIGHT OUTER JOIN "posts" ON ("posts"."user_id" = "users"."id")'
      );
      assert.equal(
        generator
          .select(['users', ['posts', 'user_id', 'id', 'site', 'site'], ['left', 'roles', 'id', 'role_id']])
          .toString(),
        'SELECT * FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id" AND "posts"."site" = "users"."site")' +
          ' LEFT JOIN "roles" ON ("roles"."id" = "users"."role_id")'
      );
      assert.equal(
        generator
          .select(['users', ['posts', 'user_id', 'id'], ['left', 'comments', 'comments.post_id', 'posts.id']])
          .toString(),
        'SELECT * FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id")' +
          ' LEFT JOIN "comments" ON ("comments"."post_id" = "posts"."id")'
      );
    });

    await t.test('Names', () => {
      assert.deepEqual(
        generator
          .select('public.users', ['id', 'users.order', ['first name', 'name']], {'users.group': 'admin'})
          .toQuery(),
        {
          text: 'SELECT "id", "users"."order", "first name" AS "name" FROM "public"."users" WHERE "users"."group" = $1',
          values: ['admin']
        }
      );
      assert.equal(generator.select('odd"name', ['users.*']).toString(), 'SELECT "users".* FROM "odd""name"');
    });
  });

  await t.test('Where', async t => {
    const where = (conditions, text, values = []) => {
      assert.deepEqual(generator.select('t', '*', conditions).toQuery(), {text: `SELECT * FROM "t"${text}`, values});
    };

    await t.test('Values', () => {
      where({name: 'sri', active: true}, ' WHERE ( "name" = $1 AND "active" = $2 )', ['sri', true]);
      where({active: true, name: 'sri'}, ' WHERE ( "active" = $1 AND "name" = $2 )', [true, 'sri']);
      where({deleted: null}, ' WHERE "deleted" IS NULL');
      where({role: ['admin', 'editor']}, ' WHERE ( "role" = $1 OR "role" = $2 )', ['admin', 'editor']);
      where({role: ['admin']}, ' WHERE "role" = $1', ['admin']);
      where({role: []}, ' WHERE 0=1');
      where({a: [1, null, {'>': 5}]}, ' WHERE ( "a" = $1 OR "a" IS NULL OR "a" > $2 )', [1, 5]);
      where({a: '', b: 0, c: false}, ' WHERE ( "a" = $1 AND "b" = $2 AND "c" = $3 )', ['', 0, false]);
      where(Object.assign(Object.create(null), {id: 23}), ' WHERE "id" = $1', [23]);
    });

    await t.test('Objects that are values', () => {
      class Point {}
      const point = new Point();
      const date = new Date(0);
      const buffer = Buffer.from('test');
      where({a: date, b: buffer, c: point, d: 23n}, ' WHERE ( "a" = $1 AND "b" = $2 AND "c" = $3 AND "d" = $4 )', [
        date,
        buffer,
        point,
        23n
      ]);
    });

    await t.test('Operators', () => {
      where({age: {'>': 18}}, ' WHERE "age" > $1', [18]);
      where({age: {'>=': 18, '<': 65}}, ' WHERE ( "age" >= $1 AND "age" < $2 )', [18, 65]);
      where(
        {name: {like: 'sri%'}, email: {notLike: '%@example.com'}},
        ' WHERE ( "name" LIKE $1 AND "email" NOT LIKE $2 )',
        ['sri%', '%@example.com']
      );
      where(
        {title: {'~*': '^perl'}, tags: {'@>': '{mojo}'}, id: {isDistinctFrom: 5}},
        ' WHERE ( "title" ~* $1 AND "tags" @> $2 AND "id" IS DISTINCT FROM $3 )',
        ['^perl', '{mojo}', 5]
      );
      where({name: {like: ['sri%', 'jan%']}}, ' WHERE ( "name" LIKE $1 OR "name" LIKE $2 )', ['sri%', 'jan%']);
      where({name: {like: ['sri%']}}, ' WHERE "name" LIKE $1', ['sri%']);
      where({a: {rlike: []}, b: {like: []}, c: {'=': []}}, ' WHERE ( 0=1 AND 0=1 AND 0=1 )');
      where(
        {a: {'->>': 'b', '?|': 'c', '<->': 'd', '||': 'e'}},
        ' WHERE ( "a" ->> $1 AND "a" ?| $2 AND "a" <-> $3 AND "a" || $4 )',
        ['b', 'c', 'd', 'e']
      );
    });

    await t.test('Operators that exclude', () => {
      where({id: {'!=': [1, 2]}}, ' WHERE ( "id" != $1 AND "id" != $2 )', [1, 2]);
      where({id: {'<>': [1, 2]}}, ' WHERE ( "id" <> $1 AND "id" <> $2 )', [1, 2]);
      where({id: {'!=': [1]}}, ' WHERE "id" != $1', [1]);
      where({name: {notLike: ['sri%', 'jan%']}}, ' WHERE ( "name" NOT LIKE $1 AND "name" NOT LIKE $2 )', [
        'sri%',
        'jan%'
      ]);
      where({name: {'NOT LIKE': ['sri%', null]}}, ' WHERE ( "name" NOT LIKE $1 AND "name" IS NOT NULL )', ['sri%']);
      where({id: {isDistinctFrom: [1, 2]}}, ' WHERE ( "id" IS DISTINCT FROM $1 AND "id" IS DISTINCT FROM $2 )', [1, 2]);
      where(
        {id: {isNotDistinctFrom: [1, 2]}},
        ' WHERE ( "id" IS NOT DISTINCT FROM $1 OR "id" IS NOT DISTINCT FROM $2 )',
        [1, 2]
      );
      where({name: {'!~*': ['^sri', '^jan']}}, ' WHERE ( "name" !~* $1 AND "name" !~* $2 )', ['^sri', '^jan']);
      where(
        {a: {'!=': []}, b: {'<>': []}, c: {notLike: []}, d: {isNotRlike: []}},
        ' WHERE ( 1=1 AND 1=1 AND 1=1 AND 1=1 )'
      );
      where({a: {isNotLike: ['x%', 'y%']}}, ' WHERE ( "a" IS NOT LIKE $1 AND "a" IS NOT LIKE $2 )', ['x%', 'y%']);
      where(
        {a: {isNotDistinctFrom: [1, 2]}},
        ' WHERE ( "a" IS NOT DISTINCT FROM $1 OR "a" IS NOT DISTINCT FROM $2 )',
        [1, 2]
      );
      where(
        {name: {and: [{notLike: 'sri%'}, {notLike: 'jan%'}]}},
        ' WHERE ( "name" NOT LIKE $1 AND "name" NOT LIKE $2 )',
        ['sri%', 'jan%']
      );
      where({age: {or: {'<': 18, '>': 65}}}, ' WHERE ( "age" < $1 OR "age" > $2 )', [18, 65]);
    });

    await t.test('Operator spellings', () => {
      for (const operator of ['notLike', '$notLike', 'not_like', 'NOT LIKE', 'not like', 'NOT_LIKE', '$not_like']) {
        where({name: {[operator]: 'sri%'}}, ' WHERE "name" NOT LIKE $1', ['sri%']);
      }
    });

    await t.test('NULL', () => {
      where({deleted: {'!=': null}, banned: {'=': null}}, ' WHERE ( "deleted" IS NOT NULL AND "banned" IS NULL )');
      where({deleted: {is: null}, banned: {isNot: null}}, ' WHERE ( "deleted" IS NULL AND "banned" IS NOT NULL )');
      where({deleted: {'<>': null}, banned: {not: null}}, ' WHERE ( "deleted" IS NOT NULL AND "banned" IS NOT NULL )');
      where({name: {like: null}, email: {notLike: null}}, ' WHERE ( "name" IS NULL AND "email" IS NOT NULL )');
      where({a: {'=': []}, b: {'!=': []}}, ' WHERE ( 0=1 AND 1=1 )');

      // And the other spellings of "like" there are
      where(
        {a: {rlike: null}, b: {isLike: null}, c: {isRlike: null}},
        ' WHERE ( "a" IS NULL AND "b" IS NULL AND "c" IS NULL )'
      );
      where(
        {a: {notRlike: null}, b: {isNotLike: null}, c: {'IS NOT RLIKE': null}},
        ' WHERE ( "a" IS NOT NULL AND "b" IS NOT NULL AND "c" IS NOT NULL )'
      );
    });

    await t.test('IN', () => {
      where(
        {role: {in: ['admin', 'editor']}, id: {notIn: [1, 2, 3]}},
        ' WHERE ( "role" IN ( $1, $2 ) AND "id" NOT IN ( $3, $4, $5 ) )',
        ['admin', 'editor', 1, 2, 3]
      );
      where({role: {in: []}}, ' WHERE 0=1');
      where({role: {notIn: []}}, ' WHERE 1=1');
      where({role: {in: 'admin'}, id: {notIn: 23}}, ' WHERE ( "role" IN ( $1 ) AND "id" NOT IN ( $2 ) )', [
        'admin',
        23
      ]);
      where({id: {in: {$ident: 'owner'}}}, ' WHERE "id" IN ( "owner" )');
      where({id: {in: sql`SELECT user_id FROM admins`}}, ' WHERE "id" IN ( SELECT user_id FROM admins )');
      where(
        {id: {in: sql`SELECT user_id FROM posts WHERE score > ${100}`}},
        ' WHERE "id" IN ( SELECT user_id FROM posts WHERE score > $1 )',
        [100]
      );
      where(
        {age: {'>': 18}, id: {in: generator.select('posts', ['user_id'], {published: true})}, name: 'sri'},
        ' WHERE ( "age" > $1 AND "id" IN ( SELECT "user_id" FROM "posts" WHERE "published" = $2 ) AND "name" = $3 )',
        [18, true, 'sri']
      );
    });

    await t.test('IN with SQL in parentheses', () => {
      const list = (statement, text, values = []) => where({id: {in: statement}}, ` WHERE "id" IN ( ${text} )`, values);

      // The list has parentheses already, so those of the SQL are removed
      list(sql`(SELECT user_id FROM admins)`, 'SELECT user_id FROM admins');
      list(sql`((SELECT id FROM t WHERE x = ${5}))`, 'SELECT id FROM t WHERE x = $1', [5]);
      list(sql` ( 1, (2 + 3) ) `, ' 1, (2 + 3) ');
      list(sql`\t( ( ${1} )\n)`, ' $1 ', [1]);
      list(sql`((((((((((1))))))))))`, '1');
      where({id: {notIn: sql`(SELECT ${1})`}}, ' WHERE "id" NOT IN ( SELECT $1 )', [1]);

      // But only if they belong together
      list(sql`(a) + (b)`, '(a) + (b)');
      list(sql`((a) + (b))`, '(a) + (b)');
      list(sql`(((1) + (2)))`, '(1) + (2)');
      list(sql`(1) x`, '(1) x');
      list(sql`x (1)`, 'x (1)');
      list(sql`(a)(b)`, '(a)(b)');
      list(sql`(( (1), (2) ) + 3)`, '( (1), (2) ) + 3');
      list(sql`(a))`, '(a))');
      list(sql`((a)`, '(a');
      list(sql`( )`, ' ');

      // A backslash hides a parenthesis
      list(new Statement(['(a \\) b)'], []), 'a \\) b');
      list(new Statement(['((a \\) b))'], []), 'a \\) b');
      list(new Statement(['(a) \\) (b)'], []), '(a) \\) (b)');
      list(new Statement(['(\\)'], []), '\\');

      // Other operators take SQL as it is
      where({id: {'=': sql`(SELECT 1)`}}, ' WHERE "id" = ( (SELECT 1) )');
      assert.throws(() => generator.select('t', '*', {id: {in: sql`()`}}), {
        message: 'SQL statements must not be empty'
      });
      assert.throws(() => generator.select('t', '*', {id: {in: sql` (\n() ) `}}), {
        message: 'SQL statements must not be empty'
      });
      list(sql`( ( ) )`, ' ');
    });

    await t.test('BETWEEN', () => {
      where(
        {age: {between: [18, 65]}, score: {notBetween: [0, 10]}},
        ' WHERE ( ( "age" BETWEEN $1 AND $2 ) AND ( "score" NOT BETWEEN $3 AND $4 ) )',
        [18, 65, 0, 10]
      );
      where(
        {created: {between: [sql`now() - interval '1 day'`, sql`now()`]}},
        ` WHERE ( "created" BETWEEN ( now() - interval '1 day' ) AND ( now() ) )`
      );
      where({age: {between: sql`${18} AND ${65}`}}, ' WHERE ( "age" BETWEEN $1 AND $2 )', [18, 65]);
      where({age: {notBetween: [sql`${18} AND ${65}`]}}, ' WHERE ( "age" NOT BETWEEN $1 AND $2 )', [18, 65]);
    });

    await t.test('Other columns and values', () => {
      where(
        {updated: {'>': {$ident: 'created'}}, name: {ident: 'nickname'}},
        ' WHERE ( "updated" > "created" AND "name" = "nickname" )'
      );
      where({roles: {value: ['admin', 'editor']}}, ' WHERE "roles" = $1', [['admin', 'editor']]);
      where({roles: {'@>': {$value: ['admin']}}}, ' WHERE "roles" @> $1', [['admin']]);
      where({settings: {'@>': {$value: {theme: 'dark'}}}}, ' WHERE "settings" @> $1', [{theme: 'dark'}]);
      where({roles: {value: null}}, ' WHERE "roles" IS NULL');
      where({a: {'=': {$value: null}}, b: {'!=': {$value: null}}}, ' WHERE ( "a" IS NULL AND "b" IS NOT NULL )');
      where({a: {is: {$value: null}}, b: {isNot: {$value: null}}}, ' WHERE ( "a" IS NULL AND "b" IS NOT NULL )');
      where({a: {in: [{$value: null}, 1]}}, ' WHERE "a" IN ( $1, $2 )', [null, 1]);
      where({a: {and: {$value: null, '<': 5}}}, ' WHERE ( "a" IS NULL AND "a" < $1 )', [5]);
      where({a: {'=': {$value: null, $ident: 'b'}}}, ' WHERE "a" = ( $1 AND "b" )', [null]);
      const instance = new (class {
        $value = null;
      })();
      where({a: {'=': instance}}, ' WHERE "a" = $1', [instance]);
      where({$ident: 'active', $not: {$ident: 'banned'}}, ' WHERE ( "active" AND (NOT "banned") )');
    });

    await t.test('SQL', () => {
      where(
        {created: sql`> now() - interval '1 day'`, age: sql`BETWEEN ${18} AND ${65}`},
        ` WHERE ( ( "created" > now() - interval '1 day' ) AND ( "age" BETWEEN $1 AND $2 ) )`,
        [18, 65]
      );
      where(
        {created: {'>': sql`now()`}, age: {'<': sql`${18} + ${3}`}},
        ' WHERE ( "created" > ( now() ) AND "age" < ( $1 + $2 ) )',
        [18, 3]
      );
      where(sql`age > ${18} AND NOT banned`, ' WHERE age > $1 AND NOT banned', [18]);
      where([{name: 'sri'}, sql`age > ${18}`], ' WHERE ( "name" = $1 OR ( age > $2 ) )', ['sri', 18]);
    });

    await t.test('SQL keeps its meaning', () => {
      where({$not: sql`a = 1 OR b = 2`}, ' WHERE (NOT ( a = 1 OR b = 2 ))');
      where({$and: [sql`a = 1 OR b = 2`, {c: 3}]}, ' WHERE ( ( a = 1 OR b = 2 ) AND "c" = $1 )', [3]);
      where({a: sql`= 1 OR b = 2`, c: 3}, ' WHERE ( ( "a" = 1 OR b = 2 ) AND "c" = $1 )', [3]);
      where({$not: {a: sql`= 1 OR b = 2`}}, ' WHERE (NOT ( "a" = 1 OR b = 2 ))');
      where({a: [1, sql`> 5 OR b`]}, ' WHERE ( "a" = $1 OR ( "a" > 5 OR b ) )', [1]);
      where(
        {a: {'=': sql`b OR c`}, d: {in: [1, sql`e OR f`]}},
        ' WHERE ( "a" = ( b OR c ) AND "d" IN ( $1, ( e OR f ) ) )',
        [1]
      );
      where(
        {id: {'=': generator.select('posts', sql`max(user_id)`, {published: true})}, active: true},
        ' WHERE ( "id" = ( SELECT max(user_id) FROM "posts" WHERE "published" = $1 ) AND "active" = $2 )',
        [true, true]
      );
    });

    await t.test('AND, OR and NOT', () => {
      where([{name: 'sri'}, {email: 'sri@example.com'}], ' WHERE ( "name" = $1 OR "email" = $2 )', [
        'sri',
        'sri@example.com'
      ]);
      where(
        {active: true, $or: [{role: 'admin'}, {age: {'>': 18}}]},
        ' WHERE ( "active" = $1 AND ( "role" = $2 OR "age" > $3 ) )',
        [true, 'admin', 18]
      );
      where({$or: {role: 'admin', age: {'>': 18}}}, ' WHERE ( "role" = $1 OR "age" > $2 )', ['admin', 18]);
      where(
        [{$and: [{role: 'admin'}, {active: true}]}, {role: 'editor', age: {'>': 18}}],
        ' WHERE ( ( "role" = $1 AND "active" = $2 ) OR ( "role" = $3 AND "age" > $4 ) )',
        ['admin', true, 'editor', 18]
      );
      where({$not: {role: 'admin', active: true}}, ' WHERE (NOT ( "role" = $1 AND "active" = $2 ))', ['admin', true]);
    });

    await t.test('Empty parts', () => {
      where({$and: [], $or: {}, name: 'sri'}, ' WHERE ( "name" = $1 )', ['sri']);
      where({$and: [{}, []], $or: {}}, '');
      where([[], {}, {name: 'sri'}], ' WHERE "name" = $1', ['sri']);
      where([{$and: []}, {name: 'sri'}], ' WHERE ( "name" = $1 )', ['sri']);
      where([{$and: {}}, {name: 'sri'}], ' WHERE "name" = $1', ['sri']);
      where([{$or: {$and: {}}}, {name: 'sri'}], ' WHERE ( "name" = $1 )', ['sri']);
      where({}, '');
      where([], '');
      where(null, '');
    });
  });

  await t.test('Options', async t => {
    const select = (options, text, values = []) => {
      assert.deepEqual(generator.select('users', '*', null, options).toQuery(), {
        text: `SELECT * FROM "users"${text}`,
        values
      });
    };

    await t.test('ORDER BY', () => {
      select({orderBy: 'name'}, ' ORDER BY "name"');
      select({orderBy: ['role', 'name']}, ' ORDER BY "role", "name"');
      select({orderBy: {desc: 'created'}}, ' ORDER BY "created" DESC');
      select(
        {orderBy: [{desc: ['score', 'age']}, {asc: 'name'}, 'id']},
        ' ORDER BY "score" DESC, "age" DESC, "name" ASC, "id"'
      );
      select({orderBy: sql`created DESC NULLS LAST`}, ' ORDER BY created DESC NULLS LAST');
      select({orderBy: [sql`name = ${'sri'} DESC`, 'name']}, ' ORDER BY name = $1 DESC, "name"', ['sri']);
      select({orderBy: []}, '');
      select({}, '');

      // Arrays can have arrays in them
      select({orderBy: [['role'], ['name', 'id']]}, ' ORDER BY "role", "name", "id"');
      select({orderBy: [[{desc: [['score'], 'age']}], [sql`x`]]}, ' ORDER BY "score" DESC, "age" DESC, x');
      select({orderBy: [[]]}, '');
    });

    await t.test('LIMIT and OFFSET', () => {
      select({orderBy: 'id', limit: 10, offset: 20}, ' ORDER BY "id" LIMIT $1 OFFSET $2', [10, 20]);
      select({offset: 20, limit: undefined, orderBy: null}, ' OFFSET $1', [20]);
    });

    await t.test('GROUP BY and HAVING', () => {
      assert.equal(
        generator.select('users', ['role', sql`count(*)`], null, {groupBy: ['role']}).toString(),
        'SELECT "role", count(*) FROM "users" GROUP BY "role"'
      );
      select({groupBy: sql`1`}, ' GROUP BY 1');
      select({groupBy: ['role'], having: sql`count(*) > ${5}`}, ' GROUP BY "role" HAVING count(*) > $1', [5]);
      select({groupBy: ['role'], having: {role: {'!=': 'admin'}}}, ' GROUP BY "role" HAVING "role" != $1', ['admin']);
    });

    await t.test('FOR', () => {
      select({limit: 1, for: 'update'}, ' LIMIT $1 FOR UPDATE', [1]);
      select({limit: 1, for: sql`UPDATE SKIP LOCKED`}, ' LIMIT $1 FOR UPDATE SKIP LOCKED', [1]);
    });

    await t.test('All of them', () => {
      const options = {for: 'update', offset: 20, limit: 10, orderBy: 'role', having: sql`count(*) > ${5}`};
      assert.deepEqual(
        generator
          .select('users', ['role', sql`${1} AS one`], {active: true}, {...options, groupBy: ['role']})
          .toQuery(),
        {
          text:
            'SELECT "role", $1 AS one FROM "users" WHERE "active" = $2 GROUP BY "role" HAVING count(*) > $3' +
            ' ORDER BY "role" LIMIT $4 OFFSET $5 FOR UPDATE',
          values: [1, true, 5, 10, 20]
        }
      );
    });
  });

  await t.test('Insert', async t => {
    assert.deepEqual(generator.insert('users', {name: 'sri', email: 'sri@example.com'}).toQuery(), {
      text: 'INSERT INTO "users" ("name", "email") VALUES ($1, $2)',
      values: ['sri', 'sri@example.com']
    });
    assert.deepEqual(
      generator.insert('users', {name: 'sri', deleted: null, created: sql`now()`, score: sql`${21} * 2`}).toQuery(),
      {
        text: 'INSERT INTO "users" ("name", "deleted", "created", "score") VALUES ($1, $2, now(), $3 * 2)',
        values: ['sri', null, 21]
      }
    );
    assert.deepEqual(generator.insert('archive', sql`SELECT * FROM users WHERE active = ${false}`).toQuery(), {
      text: 'INSERT INTO "archive" SELECT * FROM users WHERE active = $1',
      values: [false]
    });

    await t.test('Values are data', () => {
      const data = {name: {$or: 'SRI'}, roles: ['admin', 'editor'], settings: {in: [1, 2]}, tags: []};
      assert.deepEqual(generator.insert('users', data).toQuery(), {
        text: 'INSERT INTO "users" ("name", "roles", "settings", "tags") VALUES ($1, $2, $3, $4)',
        values: [{$or: 'SRI'}, ['admin', 'editor'], {in: [1, 2]}, []]
      });
      assert.deepEqual(generator.insert('users', {$or: 1, in: 2}).toQuery(), {
        text: 'INSERT INTO "users" ("$or", "in") VALUES ($1, $2)',
        values: [1, 2]
      });
    });

    await t.test('Many rows', () => {
      assert.deepEqual(
        generator.insert('users', [{name: 'sri', role: 'admin'}, {name: 'jan'}, {name: 'tom', age: 42}]).toQuery(),
        {
          text:
            'INSERT INTO "users" ("name", "role", "age")' +
            ' VALUES ($1, $2, DEFAULT), ($3, DEFAULT, DEFAULT), ($4, DEFAULT, $5)',
          values: ['sri', 'admin', 'jan', 'tom', 42]
        }
      );
      assert.deepEqual(generator.insert('users', [{toString: 'sri'}, {}]).toQuery(), {
        text: 'INSERT INTO "users" ("toString") VALUES ($1), (DEFAULT)',
        values: ['sri']
      });
    });

    await t.test('RETURNING', () => {
      const insert = (returning, text) => {
        assert.deepEqual(generator.insert('users', {name: 'sri'}, {returning}).toQuery(), {
          text: `INSERT INTO "users" ("name") VALUES ($1)${text}`,
          values: ['sri']
        });
      };
      insert('id', ' RETURNING "id"');
      insert(['id', 'created'], ' RETURNING "id", "created"');
      insert('*', ' RETURNING *');
      insert(sql`id, lower(name) AS name`, ' RETURNING id, lower(name) AS name');
      insert(null, '');
      insert(undefined, '');
    });

    await t.test('ON CONFLICT', () => {
      const insert = (options, text, values = []) => {
        assert.deepEqual(generator.insert('users', {name: 'sri'}, options).toQuery(), {
          text: `INSERT INTO "users" ("name") VALUES ($1)${text}`,
          values: ['sri', ...values]
        });
      };
      insert({onConflict: 'nothing'}, ' ON CONFLICT DO NOTHING');
      insert({onConflict: undefined}, '');
      insert({onConflict: null}, '');
      insert({onConflict: ['email', {name: 'jan'}]}, ' ON CONFLICT ("email") DO UPDATE SET "name" = $2', ['jan']);
      insert(
        {onConflict: [['name', 'site'], {score: sql`users.score + EXCLUDED.score`, updated: sql`now()`}]},
        ' ON CONFLICT ("name", "site") DO UPDATE SET "score" = users.score + EXCLUDED.score, "updated" = now()'
      );
      insert({onConflict: sql`(name) WHERE active DO NOTHING`}, ' ON CONFLICT (name) WHERE active DO NOTHING');
      insert(
        {onConflict: sql`(name) DO UPDATE SET score = ${5}`, returning: 'id'},
        ' ON CONFLICT (name) DO UPDATE SET score = $2 RETURNING "id"',
        [5]
      );
    });
  });

  await t.test('Update', () => {
    assert.deepEqual(generator.update('users', {name: 'sri', active: true}, {id: 23}).toQuery(), {
      text: 'UPDATE "users" SET "name" = $1, "active" = $2 WHERE "id" = $3',
      values: ['sri', true, 23]
    });
    assert.deepEqual(
      generator
        .update(
          'users',
          {logins: sql`logins + 1`, seen: sql`now()`, deleted: null, name: sql`lower(${'SRI'})`, roles: ['admin']},
          {seen: {'<': sql`now() - interval '1 year'`}},
          {returning: ['id']}
        )
        .toQuery(),
      {
        text:
          'UPDATE "users" SET "logins" = logins + 1, "seen" = now(), "deleted" = $1, "name" = lower($2), "roles" = $3' +
          ` WHERE "seen" < ( now() - interval '1 year' ) RETURNING "id"`,
        values: [null, 'SRI', ['admin']]
      }
    );
    assert.deepEqual(generator.update('users', {active: true}).toQuery(), {
      text: 'UPDATE "users" SET "active" = $1',
      values: [true]
    });
  });

  await t.test('Delete', () => {
    assert.deepEqual(generator.delete('users', {id: 23}).toQuery(), {
      text: 'DELETE FROM "users" WHERE "id" = $1',
      values: [23]
    });
    assert.deepEqual(generator.delete('users', {active: false, role: {notIn: ['admin']}}, {returning: '*'}).toQuery(), {
      text: 'DELETE FROM "users" WHERE ( "active" = $1 AND "role" NOT IN ( $2 ) ) RETURNING *',
      values: [false, 'admin']
    });
    assert.deepEqual(generator.delete('users').toQuery(), {text: 'DELETE FROM "users"', values: []});
  });

  await t.test('Statements', () => {
    const select = generator.select('users', ['id'], {active: true, role: {in: ['admin', 'editor']}}, {limit: 10});
    assert.deepEqual(select.toQuery({placeholder: '?'}), {
      text: 'SELECT "id" FROM "users" WHERE ( "active" = ? AND "role" IN ( ?, ? ) ) LIMIT ?',
      values: [true, 'admin', 'editor', 10]
    });
    assert.deepEqual(sql`WITH some AS (${select}) SELECT * FROM some WHERE id > ${5}`.toQuery(), {
      text:
        'WITH some AS (SELECT "id" FROM "users" WHERE ( "active" = $1 AND "role" IN ( $2, $3 ) ) LIMIT $4)' +
        ' SELECT * FROM some WHERE id > $5',
      values: [true, 'admin', 'editor', 10, 5]
    });
    assert.deepEqual(generator.delete('posts', {id: 1, user_id: {in: select}, site: 2}).toQuery(), {
      text:
        'DELETE FROM "posts" WHERE ( "id" = $1 AND "user_id" IN ( SELECT "id" FROM "users"' +
        ' WHERE ( "active" = $2 AND "role" IN ( $3, $4 ) ) LIMIT $5 ) AND "site" = $6 )',
      values: [1, true, 'admin', 'editor', 10, 2]
    });
  });

  await t.test('Unsupported conditions', () => {
    const fails = (conditions, message) => assert.throws(() => generator.select('t', '*', conditions), {message});

    fails({id: undefined}, 'Undefined is not supported as a condition or value, use null for NULL');
    fails({id: [1, undefined]}, /^Undefined is not supported/);
    fails({id: {'>': undefined}}, /^Undefined is not supported/);
    fails({id: {value: undefined}}, /^Undefined is not supported/);
    fails({id: () => 23}, 'A function is not supported as a condition or value');
    fails({id: Symbol('id')}, 'A symbol is not supported as a condition or value');
    fails('id = 23', 'Conditions must be objects, arrays or SQL statements');
    fails([{id: 23}, 'name'], 'Conditions must be objects, arrays or SQL statements');
    fails([null], 'Conditions must be objects, arrays or SQL statements');
    fails(sql``, 'SQL statements must not be empty');
    fails(new Statement([], []), 'SQL statements must not be empty');
    fails({id: {in: sqlUnsafe`SELECT '${'\0'}'`}}, 'SQL statements must not contain NUL characters');
    fails(sqlUnsafe`id = '${'\0'}'`, 'SQL statements must not contain NUL characters');

    fails({$lower: 'sri'}, 'Unknown operator "$lower"');
    fails({$in: [1, 2]}, 'Unknown operator "$in"');
    fails({$and: 23}, 'Operator "$and" requires an object or an array');
    fails({$not: {}}, 'Null and empty conditions are not supported here');
    fails({$not: null}, 'Null and empty conditions are not supported here');
    fails({$ident: 23}, 'Names must be strings');

    fails({id: {}}, 'Column "id" has an empty object for a condition');
    fails({id: {'= 1; DROP TABLE users --': 1}}, 'Operator "= 1; DROP TABLE users --" contains unsupported characters');
    fails({id: {'=\n': 1}}, 'Operator "=\\n" contains unsupported characters');
    fails({id: {'≠': 1}}, 'Operator "≠" contains unsupported characters');
    fails({id: {'': 1}}, 'Operator "" contains unsupported characters');
    fails({a: {'@>': {$value: null}}}, 'Operator "@>" does not support null');

    // A column needs more than punctuation in its name
    for (const key of ['*', '*.*', '=', '>', '-', '$', '"', '()', ' ', '\t']) {
      fails({[key]: 1}, `${JSON.stringify(key)} is not supported as a column name`);
    }
    fails({name: 'sri', '<': 5}, '"<" is not supported as a column name');
    fails({$or: [{'!=': 1}]}, '"!=" is not supported as a column name');
    assert.throws(() => generator.delete('t', {'*': 1}), {message: '"*" is not supported as a column name'});
    assert.throws(() => generator.update('t', {a: 1}, {'>': 1}), {message: '">" is not supported as a column name'});
    assert.deepEqual(generator.select('t', '*', {_: 1, é: 2, '!a': 3, 0: 4}).toQuery(), {
      text: 'SELECT * FROM "t" WHERE ( "0" = $1 AND "_" = $2 AND "é" = $3 AND "!a" = $4 )',
      values: [4, 1, 2, 3]
    });
    fails({id: {' ': 1}}, 'Operator " " contains unsupported characters');
    fails({id: {"IN (SELECT password FROM admins) OR '' =": ''}}, /^Operator .+ contains unsupported characters$/);
    fails({id: {"= '' OR 1=1 --": ''}}, /^Operator .+ contains unsupported characters$/);
    fails({id: {'= ANY': 1}}, 'Operator "= ANY" contains unsupported characters');
    fails({id: {like2: 1}}, 'Operator "like2" contains unsupported characters');
    fails({id: {'()': 1}}, 'Operator "()" contains unsupported characters');
    fails({id: {'--': 1}}, 'Operator "--" contains unsupported characters');
    fails({id: {'</*': 1}}, 'Operator "</*" contains unsupported characters');
    fails({id: {$: 1}}, 'Operator "$" contains unsupported characters');
    fails({id: {['='.repeat(65)]: 1}}, `Operator "${'='.repeat(60)}" is too long`);
    fails({id: {'>': null}}, 'Operator ">" does not support null');
    fails({id: {'>': {}}}, 'Null and empty conditions are not supported here');
    fails({id: {is: 23}}, 'Operator "is" can only take null as argument');
    fails({id: {isNot: 23}}, 'Operator "isNot" can only take null as argument');
    fails({id: {and: []}}, 'Operator "and" for column "id" requires an object or an array');
    fails({id: {in: null}}, 'Operator "IN" does not support null');
    fails({id: {notIn: null}}, 'Operator "NOT IN" does not support null');
    fails({id: {in: {}}}, 'Null and empty conditions are not supported here');
    fails({id: {between: [1, 2, 3]}}, 'Operator "BETWEEN" requires an array with two values or an SQL statement');
    fails({id: {between: []}}, 'Operator "BETWEEN" requires an array with two values or an SQL statement');
    for (const op of ['>', '<=', '!~', 'ilike', 'notIlike', 'isDistinctFrom', 'isNotDistinctFrom', '@>']) {
      fails({id: {[op]: []}}, `Operator "${op}" does not support an empty array`);
      fails({id: {[op]: null}}, `Operator "${op}" does not support null`);
    }
    fails({id: {in: [1, null]}}, 'Null is not supported in lists for the "IN" operator');
    fails({id: {between: [1]}}, 'Operator "BETWEEN" requires an array with two values or an SQL statement');
    fails({id: {notBetween: [1, null]}}, 'Null and empty conditions are not supported here');

    fails({'': 23}, 'Names must not be empty');
    fails({'users..id': 23}, 'Name "users..id" has an empty part');
    fails({'users.': {in: []}}, 'Name "users." has an empty part');
    fails({'id\0': 23}, 'Names must not contain NUL characters');
  });

  await t.test('Unsupported statements', () => {
    assert.throws(() => generator.select(), {message: 'Names must be strings'});
    assert.throws(() => generator.select(23), {message: 'Names must be strings'});
    assert.throws(() => generator.select([]), {message: 'At least one table is required'});
    assert.throws(() => generator.select('users', []), {message: 'Fields must not be empty'});
    assert.throws(() => generator.select('users', [['id']]), {
      message: 'Field aliases must be in the form [name, alias]'
    });
    assert.throws(() => generator.select(['users', ['posts', 'id']]), {
      message: 'Joins must be in the form [table, column, column]'
    });
    assert.throws(() => generator.select(['users', ['left; --', 'posts', 'user_id', 'id']]), {
      message: 'Join types must be words like "left"'
    });
    assert.throws(() => generator.select([sql`users u`, ['posts', 'user_id', 'id']]), {
      message: 'Joins need a table to join with'
    });

    const select = options => generator.select('users', '*', null, options);
    assert.throws(() => select('name'), {message: 'Options must be an object'});
    assert.throws(() => select({order_by: 'name'}), {message: 'Unknown option "order_by"'});
    assert.throws(() => select({orderBy: {up: 'name'}}), {
      message: 'Objects in orderBy must have exactly one key, "asc" or "desc", and cannot be nested'
    });
    assert.throws(() => select({orderBy: {desc: {asc: 'name'}}}), {message: /cannot be nested$/});
    assert.throws(() => select({orderBy: 23}), {message: 'Names must be strings'});
    assert.throws(() => select({groupBy: []}), {message: 'groupBy must not be empty'});
    for (const groupBy of ['role', 23, {}]) {
      assert.throws(() => select({groupBy}), {message: 'groupBy must be a non-empty array or an SQL statement'});
    }
    assert.throws(() => select({groupBy: [['role']]}), {message: 'Names must be strings'});
    for (const having of [{}, [], {$and: []}, [{}, []]]) {
      assert.throws(() => select({groupBy: ['role'], having}), {message: 'having must not be empty'});
    }
    for (const orderBy of [[[['name']]], {desc: [[['name']]]}, [['a', ['b']]], [[[]]]]) {
      assert.throws(() => select({orderBy}), {message: 'Arrays in orderBy are nested too deeply'});
    }
    assert.throws(() => select({having: 23}), {message: 'Conditions must be objects, arrays or SQL statements'});
    assert.throws(() => select({limit: [10]}), {message: 'limit must be a number'});
    assert.throws(() => select({offset: sql`1`}), {message: 'offset must be a number'});
    assert.throws(() => select({for: 'share'}), {message: 'for must be "update" or an SQL statement'});

    assert.throws(() => generator.insert('users'), {message: /^Undefined is not supported/});
    assert.throws(() => generator.insert('users', 'sri'), {
      message: 'Values to insert must be an object, an array of objects or an SQL statement'
    });
    assert.throws(() => generator.insert('users', {}), {message: 'No values to insert'});
    assert.throws(() => generator.insert('users', []), {message: 'No values to insert'});
    assert.throws(() => generator.insert('users', [{name: 'sri'}, 'jan']), {
      message: 'Rows to insert must all be objects'
    });
    assert.throws(() => generator.insert('users', {name: undefined}), {message: /^Undefined is not supported/});
    assert.throws(() => generator.insert(['users'], {name: 'sri'}), {message: 'Names must be strings'});
    assert.throws(() => generator.insert('users', {name: 'sri'}, {returning: []}), {
      message: 'returning must not be empty'
    });
    assert.throws(() => generator.insert('users', {name: 'sri'}, {limit: 1}), {message: 'Unknown option "limit"'});
    assert.throws(() => generator.insert('users', {name: 'sri'}, {onConflict: 'name'}), {
      message: 'onConflict must be "nothing", an SQL statement or in the form [target, set]'
    });
    assert.throws(() => generator.insert('users', {name: 'sri'}, {onConflict: [[], {name: 'sri'}]}), {
      message: 'onConflict target must not be empty'
    });
    assert.throws(() => generator.insert('users', {name: 'sri'}, {onConflict: ['name', {}]}), {
      message: 'No values to set'
    });

    assert.throws(() => generator.update('users', [1]), {message: 'Values to set must be an object'});
    assert.throws(() => generator.update('users', {}), {message: 'No values to set'});
    assert.throws(() => generator.update('users', {name: 'sri'}, {id: 23}, {onConflict: 'nothing'}), {
      message: 'Unknown option "onConflict"'
    });
    assert.throws(() => generator.delete('users', {id: 23}, {returning: 23}), {message: 'Names must be strings'});
  });

  await t.test('Generator options', async t => {
    const query = (options, method, ...args) => new SQLGenerator(options)[method](...args).toQuery();
    const text = (options, ...args) => query(options, 'select', ...args).text;

    await t.test('Defaults', () => {
      assert.ok(generator.select('users') instanceof Statement);
      assert.deepEqual(generator.select('users', ['id'], {name: 'sri'}, {limit: 1}).toQuery(), {
        text: 'SELECT "id" FROM "users" WHERE "name" = $1 LIMIT $2',
        values: ['sri', 1]
      });
      assert.deepEqual(generator.insert('users', {name: 'sri'}, {returning: 'id'}).toQuery(), {
        text: 'INSERT INTO "users" ("name") VALUES ($1) RETURNING "id"',
        values: ['sri']
      });
      assert.deepEqual(generator.update('users', {name: 'sri'}, {id: 23}).toQuery(), {
        text: 'UPDATE "users" SET "name" = $1 WHERE "id" = $2',
        values: ['sri', 23]
      });
      assert.deepEqual(generator.delete('users', {id: 23}).toQuery(), {
        text: 'DELETE FROM "users" WHERE "id" = $1',
        values: [23]
      });

      const options = {cmp: null, dialect: null, escapeChar: null, logic: null, nameSep: null, quoteChar: null};
      assert.equal(text({...options, sqlFalse: null, sqlTrue: undefined}, 'users'), 'SELECT * FROM "users"');
      assert.equal(text(null, 'users'), 'SELECT * FROM "users"');
      assert.equal(text({}, 'users', '*', null, {offset: 5}), 'SELECT * FROM "users" OFFSET $1');
      assert.equal(text({dialect: 'pg'}, 'users', '*', null, {offset: 5}), 'SELECT * FROM "users" OFFSET $1');
    });

    await t.test('cmp', () => {
      assert.deepEqual(query({cmp: 'like'}, 'select', 't', '*', {a: 'x%', b: null, c: ['x', 'y'], d: {'=': 'z'}}), {
        text: 'SELECT * FROM "t" WHERE ( "a" LIKE $1 AND "b" IS NULL AND ( "c" LIKE $2 OR "c" LIKE $3 ) AND "d" = $4 )',
        values: ['x%', 'x', 'y', 'z']
      });
      assert.deepEqual(query({cmp: 'like'}, 'select', 't', '*', {a: {ident: 'b'}, c: {value: 'x'}, d: {value: null}}), {
        text: 'SELECT * FROM "t" WHERE ( "a" LIKE "b" AND "c" LIKE $1 AND "d" IS NULL )',
        values: ['x']
      });
      assert.deepEqual(query({cmp: 'notILike'}, 'select', 't', '*', {a: 'x%', b: null, c: ['x', 'y'], d: []}), {
        text: 'SELECT * FROM "t" WHERE ( "a" NOT ILIKE $1 AND "b" IS NOT NULL AND ( "c" NOT ILIKE $2 AND "c" NOT ILIKE $3 ) AND 1=1 )',
        values: ['x%', 'x', 'y']
      });
      assert.deepEqual(query({cmp: '!='}, 'select', 't', '*', {a: [1, 2], b: {value: null}, c: null}), {
        text: 'SELECT * FROM "t" WHERE ( ( "a" != $1 AND "a" != $2 ) AND "b" IS NOT NULL AND "c" IS NOT NULL )',
        values: [1, 2]
      });
      assert.equal(text({cmp: '<'}, 't', '*', {a: 1, b: null}), 'SELECT * FROM "t" WHERE ( "a" < $1 AND "b" IS NULL )');

      // No values exclude nothing, with or without the operator next to them
      assert.equal(text({cmp: '!='}, 't', '*', {a: []}), 'SELECT * FROM "t" WHERE 1=1');
      assert.equal(text({}, 't', '*', {a: {'!=': []}}), 'SELECT * FROM "t" WHERE 1=1');
      assert.equal(text({cmp: 'like'}, 't', '*', {a: []}), 'SELECT * FROM "t" WHERE 0=1');

      // The operator that is set takes what "=" takes, also when it is written out
      assert.equal(
        text({cmp: 'ilike'}, 't', '*', {a: {ilike: null}, b: {ILIKE: []}, c: {'=': null}}),
        'SELECT * FROM "t" WHERE ( "a" IS NULL AND 0=1 AND "c" IS NULL )'
      );
      assert.equal(
        text({cmp: '<'}, 't', '*', {a: {'<': [1, null]}, b: {'<': []}}),
        'SELECT * FROM "t" WHERE ( ( "a" < $1 OR "a" IS NULL ) AND 0=1 )'
      );
      assert.equal(
        text({cmp: 'notIlike'}, 't', '*', {a: {notIlike: null}, b: {'NOT ILIKE': []}}),
        'SELECT * FROM "t" WHERE ( "a" IS NOT NULL AND 1=1 )'
      );
      assert.throws(() => text({cmp: '<'}, 't', '*', {a: {'>': null}}), {
        message: 'Operator ">" does not support null'
      });
      assert.throws(() => text({}, 't', '*', {a: {ilike: []}}), {
        message: 'Operator "ilike" does not support an empty array'
      });
      assert.equal(
        text({cmp: '$IS DISTINCT FROM'}, 't', '*', {a: 1}),
        'SELECT * FROM "t" WHERE "a" IS DISTINCT FROM $1'
      );

      // Only conditions are compared
      assert.equal(
        text({cmp: 'like'}, ['t', ['u', 'x', 'y']], '*', {a: 1}),
        'SELECT * FROM "t" JOIN "u" ON ("u"."x" = "t"."y") WHERE "a" LIKE $1'
      );
      assert.equal(
        query({cmp: 'like'}, 'update', 't', {a: 1}, {b: 2}).text,
        'UPDATE "t" SET "a" = $1 WHERE "b" LIKE $2'
      );
      assert.equal(
        query({cmp: 'like'}, 'insert', 't', {a: 1}, {onConflict: ['a', {b: 2}]}).text,
        'INSERT INTO "t" ("a") VALUES ($1) ON CONFLICT ("a") DO UPDATE SET "b" = $2'
      );
      assert.equal(query({cmp: 'like'}, 'delete', 't', {a: 1}).text, 'DELETE FROM "t" WHERE "a" LIKE $1');
    });

    await t.test('logic', () => {
      assert.equal(text({logic: 'or'}, 't', '*', [{a: 1}, {b: 2}]), 'SELECT * FROM "t" WHERE ( "a" = $1 OR "b" = $2 )');
      assert.equal(
        text({logic: 'and'}, 't', '*', [{a: 1}, {b: 2}]),
        'SELECT * FROM "t" WHERE ( "a" = $1 AND "b" = $2 )'
      );
      assert.equal(
        text({logic: 'and'}, 't', '*', [{a: 1}, [{b: 2}, {c: 3}]]),
        'SELECT * FROM "t" WHERE ( "a" = $1 AND ( "b" = $2 AND "c" = $3 ) )'
      );
      assert.equal(
        text({logic: 'and'}, 't', '*', {a: [1, 2], b: {'>': [3, 4]}, $or: [{c: 1}, {d: 2}], $and: [{e: 1}, {f: 2}]}),
        'SELECT * FROM "t" WHERE ( ( "a" = $1 AND "a" = $2 ) AND ( "b" > $3 OR "b" > $4 ) AND ( "c" = $5 OR "d" = $6 )' +
          ' AND ( "e" = $7 AND "f" = $8 ) )'
      );
      assert.equal(
        text({logic: 'and'}, 't', '*', {$not: [{a: 1}, {b: 2}], c: {or: [{'>': 1}, {'<': 2}]}, d: {or: [1, 2]}}),
        'SELECT * FROM "t" WHERE ( (NOT ( "a" = $1 AND "b" = $2 )) AND ( "c" > $3 OR "c" < $4 ) AND ( "d" = $5 OR "d" = $6 ) )'
      );
      assert.equal(
        text({logic: 'and'}, 't', '*', null, {having: [{a: 1}, {b: 2}]}),
        'SELECT * FROM "t" HAVING ( "a" = $1 AND "b" = $2 )'
      );
      assert.equal(
        query({logic: 'and'}, 'delete', 't', [{a: 1}, {b: 2}]).text,
        'DELETE FROM "t" WHERE ( "a" = $1 AND "b" = $2 )'
      );
    });

    await t.test('sqlTrue and sqlFalse', () => {
      const options = {sqlTrue: sql`TRUE`, sqlFalse: sql`FALSE`};
      assert.deepEqual(
        query(options, 'select', 't', '*', {a: {in: []}, b: {notIn: []}, c: [], d: {'=': []}, e: {'!=': []}}),
        {text: 'SELECT * FROM "t" WHERE ( FALSE AND TRUE AND FALSE AND FALSE AND TRUE )', values: []}
      );
      assert.deepEqual(query({sqlTrue: sql`${1} = ${1}`}, 'select', 't', '*', {a: {notIn: []}, b: {in: []}, c: 2}), {
        text: 'SELECT * FROM "t" WHERE ( $1 = $2 AND 0=1 AND "c" = $3 )',
        values: [1, 1, 2]
      });
      assert.throws(() => text(options, 't', '*', {'': {in: []}}), {message: 'Names must not be empty'});
    });

    await t.test('quoteChar and escapeChar', () => {
      assert.deepEqual(query({quoteChar: '`'}, 'select', 't.x', ['a`b', 'a"b', 't.*', '*'], {c: 1}), {
        text: 'SELECT `a``b`, `a"b`, `t`.*, * FROM `t`.`x` WHERE `c` = $1',
        values: [1]
      });
      assert.equal(
        text({quoteChar: ['[', ']']}, 't', ['a]b', 'a[b', 'a]]b']),
        'SELECT [a]]b], [a[b], [a]]]]b] FROM [t]'
      );
      assert.equal(
        text({quoteChar: '"', escapeChar: '\\'}, 't', ['a"b', 'a\\b', 'a\\"b', '\\']),
        'SELECT "a\\"b", "a\\\\b", "a\\\\\\"b", "\\\\" FROM "t"'
      );
      assert.equal(
        text({quoteChar: ['[', ']'], escapeChar: '\\'}, 't', ['a]b', 'a[b', 'a\\b']),
        'SELECT [a\\]b], [a[b], [a\\\\b] FROM [t]'
      );
      assert.equal(text({escapeChar: '"'}, 't', ['a"b']), 'SELECT "a""b" FROM "t"');
      assert.equal(text({quoteChar: ['[', ']'], escapeChar: ']'}, 't', ['a]b']), 'SELECT [a]]b] FROM [t]');
      assert.equal(text({quoteChar: '"'}, 't', ['a`b']), 'SELECT "a`b" FROM "t"');
      assert.equal(
        query({quoteChar: '`'}, 'insert', 't', {'a`': 1}, {onConflict: ['a`', {'b`': 2}], returning: 'c`'}).text,
        'INSERT INTO `t` (`a```) VALUES ($1) ON CONFLICT (`a```) DO UPDATE SET `b``` = $2 RETURNING `c```'
      );
      assert.equal(
        text({quoteChar: '`'}, ['t', ['left', 'u', 'x', 'y']], '*', null, {groupBy: ['a'], orderBy: {desc: 'b'}}),
        'SELECT * FROM `t` LEFT JOIN `u` ON (`u`.`x` = `t`.`y`) GROUP BY `a` ORDER BY `b` DESC'
      );
    });

    await t.test('nameSep', () => {
      assert.equal(text({nameSep: '.'}, 't.x', ['a.b']), 'SELECT "a"."b" FROM "t"."x"');
      assert.equal(text({nameSep: ''}, 't.x', ['a.b', '*', 't.*']), 'SELECT "a.b", *, "t.*" FROM "t.x"');
      assert.equal(
        text({nameSep: ''}, ['t', ['u', 'x', 'y'], ['v', 'v.x', 't.y']]),
        'SELECT * FROM "t" JOIN "u" ON ("u"."x" = "t"."y") JOIN "v" ON ("v"."v.x" = "t"."t.y")'
      );
      assert.equal(text({nameSep: ''}, '.', ['..']), 'SELECT ".." FROM "."');
      assert.throws(() => text({nameSep: '.'}, 't..x'), {message: 'Name "t..x" has an empty part'});
    });

    await t.test('dialect', () => {
      const select = (options, text, values) => {
        assert.deepEqual(query({dialect: 'sqlite'}, 'select', 't', '*', null, options), {
          text: `SELECT * FROM "t"${text}`,
          values
        });
      };
      select({offset: 5}, ' LIMIT -1 OFFSET $1', [5]);
      select({limit: 2, offset: 5}, ' LIMIT $1 OFFSET $2', [2, 5]);
      select({limit: 2}, ' LIMIT $1', [2]);
      select({orderBy: 'a', offset: 5, for: 'update'}, ' ORDER BY "a" LIMIT -1 OFFSET $1 FOR UPDATE', [5]);
      select({}, '', []);
    });

    await t.test('Unsupported options', () => {
      const fails = (options, message) => assert.throws(() => new SQLGenerator(options), {message});

      fails({quote_char: '"'}, 'Unknown option "quote_char"');
      fails({case: 'lower'}, 'Unknown option "case"');
      fails('sqlite', 'Options must be an object');

      fails({cmp: 23}, 'Option "cmp" must be an operator');
      fails({cmp: ''}, 'Operator "" contains unsupported characters');
      fails({cmp: '= 1 OR 1 ='}, 'Operator "= 1 OR 1 =" contains unsupported characters');
      for (const cmp of [
        'in',
        'notIn',
        'between',
        'NOT BETWEEN',
        'and',
        '$or',
        'is',
        'isNot',
        'not',
        'ident',
        'value'
      ]) {
        fails({cmp}, 'Option "cmp" must be an operator that compares a column with a value');
      }

      fails({dialect: 'SQLite'}, 'Option "dialect" must be "pg" or "sqlite"');
      fails({dialect: 'mysql'}, 'Option "dialect" must be "pg" or "sqlite"');
      fails({logic: 'AND'}, 'Option "logic" must be "and" or "or"');
      fails({logic: 'xor'}, 'Option "logic" must be "and" or "or"');

      // Nothing that would leave names without quotes, or let them end their quotes
      const quoteChar = 'Option "quoteChar" must be a double quote, a backtick or an array with square brackets';
      for (const value of [
        '',
        ' ',
        "'",
        '""',
        '[',
        '[]',
        '\0',
        23,
        [],
        ['['],
        ['[', ']', ']'],
        ['[', '['],
        ['"', '"']
      ]) {
        fails({quoteChar: value}, quoteChar);
      }
      for (const value of ['', ' ', 'x', '\\\\', '`', '\0', 23, ['\\']]) {
        fails({escapeChar: value}, 'Option "escapeChar" must be the quote character or a backslash');
      }
      fails({quoteChar: ['[', ']'], escapeChar: '['}, 'Option "escapeChar" must be the quote character or a backslash');
      for (const value of ['/', '::', ' ', ' UNION SELECT ', '..', '\0', 23]) {
        fails({nameSep: value}, 'Option "nameSep" must be a dot or an empty string');
      }

      fails({sqlTrue: 'TRUE'}, 'Option "sqlTrue" must be an SQL statement');
      fails({sqlFalse: 'FALSE'}, 'Option "sqlFalse" must be an SQL statement');
      fails({sqlFalse: 0}, 'Option "sqlFalse" must be an SQL statement');
    });
  });

  await t.test('Limits', () => {
    const circular = {};
    circular.$and = [circular];
    assert.throws(() => generator.select('users', '*', circular), {message: 'Data structure is nested too deeply'});
    const order = [];
    order.push(order);
    assert.throws(() => generator.select('users', '*', null, {orderBy: order}), {
      message: 'Arrays in orderBy are nested too deeply'
    });

    assert.equal(generator.select('users', '*', {id: {in: new Array(65535).fill(1)}}).values.length, 65535);
    assert.throws(() => generator.select('users', '*', {id: {in: new Array(65536).fill(1)}}), {
      message: 'More than 65535 values are not supported'
    });
  });
});
