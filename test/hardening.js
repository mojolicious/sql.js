import assert from 'node:assert/strict';
import test from 'node:test';
import {sql, SQLGenerator, Statement} from '../src/sql.ts';

// No input may make the generator hang, overflow the stack or run code of the caller. These are the hand-written tests
// SQL::Abstract::XS has for that, and for its options and for Unicode, as far as they apply here.
test('Hardening', async t => {
  const generator = new SQLGenerator();
  const where = conditions => generator.select('t', '*', conditions).toQuery();
  const fails = (fn, message) => assert.throws(fn, {message});
  const tooDeep = 'Data structure is nested too deeply';
  const tooLarge = 'Data structure is too large';
  const tooMany = 'More than 65535 values are not supported';
  const nest = (value, times, wrap) => {
    for (let i = 0; i < times; i++) value = wrap(value);
    return value;
  };
  const numbers = length => Array.from({length}, (_, i) => i + 1);

  await t.test('Nesting limit', () => {
    assert.equal(where(nest({a: 1}, 20, w => ({$and: [w, {b: 1}]}))).values.length, 21);
    fails(() => where(nest({a: 1}, 200, w => ({$and: [w, {b: 1}]}))), tooDeep);
    fails(() => where(nest([{a: 1}], 200, w => [w])), tooDeep);
    fails(() => where(nest({a: 1}, 200, w => ({$not: w}))), tooDeep);
    fails(() => where(nest({a: 1}, 200, w => ({a: {and: w}}))), tooDeep);

    const values = nest([1], 200, v => [v]);
    fails(() => where({a: values}), tooDeep);
    fails(() => where({a: {in: values}}), tooDeep);
    fails(() => where({a: {'=': values}}), tooDeep);
    fails(() => where({a: {between: [values, 1]}}), tooDeep);
    fails(() => generator.select('t', '*', null, {having: nest({a: 1}, 200, w => ({$not: w}))}), tooDeep);
    const order = 'Arrays in orderBy are nested too deeply';
    fails(() => generator.select('t', '*', null, {orderBy: nest(['a'], 200, o => [o])}), order);
    fails(() => generator.select('t', '*', null, {orderBy: nest([], 30, o => [o, o])}), order);

    // Values are not walked
    const deep = nest(1, 1000, v => [v]);
    assert.equal(generator.insert('t', {a: deep}).values[0], deep);
    assert.deepEqual(generator.update('t', {a: {coalesce: values}}).toQuery(), {
      text: 'UPDATE "t" SET "a" = $1',
      values: [{coalesce: values}]
    });
  });

  await t.test('Circular structures', () => {
    const object = {};
    object.$and = [object];
    fails(() => where(object), tooDeep);
    const array = [];
    array.push(array);
    fails(() => where(array), tooDeep);
    const values = [1];
    values.push(values);
    fails(() => where({a: values}), tooDeep);
    fails(() => where({a: {'!=': values}}), tooDeep);
    const operators = {};
    operators.or = operators;
    fails(() => where({a: operators}), tooDeep);
    const not = {};
    not.$not = not;
    fails(() => generator.delete('t', not), tooDeep);

    assert.equal(generator.update('t', {a: values}).values[0], values);
    assert.equal(generator.insert('t', [{a: object}]).values[0], object);
  });

  await t.test('Data that uses the same structure many times', () => {
    fails(() => where(nest({a: 1}, 40, w => ({$and: [w, w]}))), tooMany);

    // No values and no SQL, so only the work is limited
    fails(() => where(nest([], 30, w => [w, w])), tooLarge);
    fails(() => where(nest(new Array(100000).fill([]), 30, w => [w, w])), tooLarge);
    fails(() => where({a: nest([], 30, v => [v, v])}), tooLarge);
    fails(() => where({a: nest({in: []}, 30, o => ({and: [o, o]}))}), tooLarge);

    // A name that is checked and not written is work too
    const long = 'x'.repeat(1_000_000);
    assert.equal(where({[long]: {in: []}}).text, 'SELECT * FROM "t" WHERE 0=1');
    assert.equal(where({[long]: {notIn: []}}).text, 'SELECT * FROM "t" WHERE 1=1');
    fails(() => where({[long]: new Array(100).fill({in: []})}), tooLarge);
    fails(() => where({[long]: new Array(100).fill({'!=': []})}), tooLarge);

    assert.equal(where({a: {in: numbers(65535)}}).values.length, 65535);
    fails(() => where({a: {in: numbers(65536)}}), tooMany);
    fails(() => generator.insert('t', new Array(32768).fill({a: 1, b: 2})), tooMany);
    fails(() => generator.update('t', Object.fromEntries(numbers(65536).map(n => [`k${n}`, n]))), tooMany);
    fails(() => where(new Statement(new Array(65537).fill(''), numbers(65536))), tooMany);

    const sqlite = new SQLGenerator({dialect: 'sqlite'});
    const most = sqlite.select('t', '*', {a: {in: numbers(65534)}}, {offset: 1}).toQuery();
    assert.equal(most.values.length, 65535);
    assert.match(most.text, / LIMIT -1 OFFSET \$65535$/);
    fails(() => sqlite.select('t', '*', {a: {in: numbers(65535)}}, {offset: 1}), tooMany);
  });

  // Small data that asks for a lot of work or memory, and that the limit for values does not stop
  await t.test('Work that leaves nothing behind', () => {
    const none = new Array(10000).fill([]);
    fails(() => where(new Array(10000).fill(none)), tooLarge);
    const orderBy = new Array(100).fill(new Array(100).fill({desc: none}));
    fails(() => generator.select('t', '*', null, {orderBy}), tooLarge);

    const row = Object.fromEntries(numbers(10000).map(n => [`k${n}`, 1]));
    fails(() => generator.insert('t', new Array(1000).fill(row)), tooLarge);
    const own = numbers(10000).map(n => ({[`k${n}`]: 1}));
    fails(() => generator.insert('t', own), tooLarge);

    const long = 'x'.repeat(1_000_000);
    fails(() => generator.insert('t', [{[long]: 1}, ...new Array(100).fill({a: 1})]), tooLarge);

    // The largest insert PostgreSQL takes, with the longest names it has
    const names = numbers(15).map(n => `c${String(n).padStart(62, '0')}`);
    const largest = new Array(4369).fill(Object.fromEntries(names.map(name => [name, 1])));
    assert.equal(generator.insert('t', largest).values.length, 65535);
  });

  await t.test('Data from outside is a value with $value', () => {
    for (const data of [{'= 0 OR 1 =': 1}, {'>': 0}, {$or: [{a: 1}]}, {$ident: 'b'}, ['and', 10], [], {}]) {
      const value = {$value: data};
      const same = (conditions, sql, values = [data]) =>
        assert.deepEqual(where(conditions), {text: `SELECT * FROM "t" WHERE ${sql}`, values});
      same({a: value}, '"a" = $1');
      same({a: {'>': value}}, '"a" > $1');
      same({a: {in: [value]}}, '"a" IN ( $1 )');
      same({a: {between: [value, value]}}, '( "a" BETWEEN $1 AND $2 )', [data, data]);
    }
  });

  await t.test('Objects are values and never asked for anything', () => {
    let calls = 0;
    class Loud {
      toJSON() {
        return calls++;
      }
      toString() {
        return String(calls++);
      }
      valueOf() {
        return calls++;
      }
      [Symbol.toPrimitive]() {
        return calls++;
      }
    }
    const object = new Loud();

    assert.deepEqual(where({a: object, b: [object], c: {in: [object]}, d: {'>': object}, e: {$value: object}}), {
      text: 'SELECT * FROM "t" WHERE ( "a" = $1 AND "b" = $2 AND "c" IN ( $3 ) AND "d" > $4 AND "e" = $5 )',
      values: [object, object, object, object, object]
    });
    assert.deepEqual(generator.insert('t', {a: object}).values, [object]);
    assert.deepEqual(generator.insert('t', [{a: object}, {a: [object]}]).values, [object, [object]]);
    assert.deepEqual(generator.update('t', {a: object}, {b: object}).values, [object, object]);
    assert.deepEqual(generator.select('t', '*', null, {limit: object, offset: object}).values, [object, object]);
    assert.deepEqual(where(sql`a = ${object}`).values, [object]);
    assert.deepEqual(generator.insert('t', {a: 1}, {onConflict: ['a', {a: object}]}).values, [1, object]);

    const names = 'Names must be strings';
    fails(() => generator.select(object), names);
    fails(() => generator.select([object]), names);
    fails(() => generator.select(['t', ['u', object, 'id']]), names);
    fails(() => generator.select('t', object), names);
    fails(() => generator.select('t', [object]), names);
    fails(() => generator.select('t', [['a', object]]), names);
    fails(() => generator.select('t', '*', object), 'Conditions must be objects, arrays or SQL statements');
    fails(() => generator.select('t', '*', [object]), 'Conditions must be objects, arrays or SQL statements');
    fails(() => generator.select('t', '*', null, {orderBy: object}), names);
    fails(() => generator.select('t', '*', null, {orderBy: [object]}), names);
    fails(() => generator.select('t', '*', null, {groupBy: [object]}), names);
    fails(() => generator.select('t', '*', null, {for: object}), 'for must be "update" or an SQL statement');
    fails(() => where({a: {ident: object}}), names);
    fails(
      () => generator.insert('t', object),
      'Values to insert must be an object, an array of objects or an SQL statement'
    );
    fails(() => generator.insert('t', [object]), 'Rows to insert must all be objects');
    fails(() => generator.insert('t', {a: 1}, object), 'Options must be an object');
    fails(() => generator.insert('t', {a: 1}, {returning: object}), names);
    fails(
      () => generator.insert('t', {a: 1}, {onConflict: object}),
      'onConflict must be "nothing", an SQL statement or in the form [target, set]'
    );
    fails(() => generator.update('t', object), 'Values to set must be an object');
    fails(() => generator.delete(object), names);
    fails(() => new SQLGenerator(object), 'Options must be an object');
    fails(
      () => new SQLGenerator({quoteChar: object}),
      'Option "quoteChar" must be a double quote, a backtick or an array with square brackets'
    );
    fails(() => new SQLGenerator({dialect: object}), 'Option "dialect" must be "pg" or "sqlite"');
    fails(() => new SQLGenerator({cmp: object}), 'Option "cmp" must be an operator');
    assert.equal(calls, 0);
  });

  await t.test('Keys that mean something to JavaScript', () => {
    const fromJSON = JSON.parse('{"__proto__": {"in": [1]}, "constructor": 2, "toString": 3}');
    assert.deepEqual(where(fromJSON), {
      text: 'SELECT * FROM "t" WHERE ( "__proto__" IN ( $1 ) AND "constructor" = $2 AND "toString" = $3 )',
      values: [1, 2, 3]
    });
    assert.deepEqual(generator.insert('t', [JSON.parse('{"__proto__": 1}'), {a: 2}]).toQuery(), {
      text: 'INSERT INTO "t" ("__proto__", "a") VALUES ($1, DEFAULT), (DEFAULT, $2)',
      values: [1, 2]
    });
    assert.deepEqual(generator.update('t', JSON.parse('{"__proto__": {"a": 1}}')).toQuery(), {
      text: 'UPDATE "t" SET "__proto__" = $1',
      values: [{a: 1}]
    });
    assert.equal({}.a, undefined);

    // What an object inherits is not looked at, and with a prototype of its own it is a value
    const inherits = Object.create({in: [1]});
    assert.deepEqual(where({a: inherits}), {text: 'SELECT * FROM "t" WHERE "a" = $1', values: [inherits]});
    const bare = Object.assign(Object.create(null), {a: 1});
    assert.deepEqual(where(bare), {text: 'SELECT * FROM "t" WHERE "a" = $1', values: [1]});
    fails(() => where({$__proto__: 1}), 'Operator "$__proto__" contains unsupported characters');
    fails(() => where({$constructor: 1}), 'Unknown operator "$constructor"');
    assert.equal(
      where({a: {constructor: 1, $toString: 2}}).text,
      'SELECT * FROM "t" WHERE ( "a" CONSTRUCTOR $1 AND "a" TO STRING $2 )'
    );
    fails(() => generator.select('t', '*', null, {constructor: 1}), 'Unknown option "constructor"');
    fails(() => new SQLGenerator({toString: 1}), 'Unknown option "toString"');
  });

  await t.test('Values that are not data', () => {
    const fn = 'A function is not supported as a condition or value';
    fails(() => where(() => 1), fn);
    fails(() => where({a: () => 1}), fn);
    fails(() => where({a: [() => 1]}), fn);
    fails(() => where({a: {in: [() => 1]}}), fn);
    fails(() => generator.insert('t', {a: () => 1}), fn);
    fails(() => generator.select('t', '*', null, {offset: () => 1}), fn);
    fails(() => where({a: Symbol('x')}), 'A symbol is not supported as a condition or value');
    fails(() => generator.select(() => 1), 'Names must be strings');
    fails(() => generator.select(5), 'Names must be strings');
    fails(() => generator.select('t', '*', null, {offset: []}), 'offset must be a number');

    const regex = /x/;
    const date = new Date(0);
    assert.deepEqual(where({a: 1.5, b: -0, c: NaN, d: 10n, e: regex, f: true, g: date, h: ''}), {
      text:
        'SELECT * FROM "t" WHERE ( "a" = $1 AND "b" = $2 AND "c" = $3 AND "d" = $4 AND "e" = $5 AND "f" = $6' +
        ' AND "g" = $7 AND "h" = $8 )',
      values: [1.5, -0, NaN, 10n, regex, true, date, '']
    });
    assert.equal(where({1.5: 1}).text, 'SELECT * FROM "t" WHERE "1"."5" = $1');

    // An array with holes has nothing in them, which is not NULL
    const undef = 'Undefined is not supported as a condition or value, use null for NULL';
    fails(() => where({a: new Array(3)}), undef);
    fails(() => where(new Array(3)), undef);
    fails(() => generator.select(new Array(3)), 'Names must be strings');
    fails(() => generator.insert('t'), undef);
    fails(() => generator.update('t'), undef);
    fails(() => generator.select(), 'Names must be strings');
    fails(() => generator.delete(), 'Names must be strings');
  });

  await t.test('Nothing is shared with the caller', () => {
    const conditions = {a: 1, b: [2, 3], c: sql`= ${4}`};
    const first = where(conditions);
    first.values.fill('changed');
    assert.deepEqual(conditions, {a: 1, b: [2, 3], c: sql`= ${4}`});
    const second = generator.select('t', '*', conditions);
    conditions.a = 5;
    conditions.b.push(6);
    assert.deepEqual(second.toQuery(), {
      text: 'SELECT * FROM "t" WHERE ( "a" = $1 AND ( "b" = $2 OR "b" = $3 ) AND ( "c" = $4 ) )',
      values: [1, 2, 3, 4]
    });

    const fields = [sql`${1} AS a`, 'b'];
    generator.select('t', fields);
    generator.select('t', fields);
    assert.deepEqual(fields, [sql`${1} AS a`, 'b']);

    // Arguments can be frozen
    const frozen = Object.freeze({a: Object.freeze([1, 2]), b: Object.freeze({in: Object.freeze([3])})});
    const options = Object.freeze({orderBy: Object.freeze(['a']), limit: 5});
    assert.deepEqual(generator.select(Object.freeze(['t']), Object.freeze(['a']), frozen, options).toQuery(), {
      text: 'SELECT "a" FROM "t" WHERE ( ( "a" = $1 OR "a" = $2 ) AND "b" IN ( $3 ) ) ORDER BY "a" LIMIT $4',
      values: [1, 2, 3, 5]
    });

    // Options are read once
    const quote = ['[', ']'];
    const settings = {quoteChar: quote, logic: 'and'};
    const brackets = new SQLGenerator(settings);
    quote[0] = quote[1] = '"';
    settings.logic = 'or';
    settings.nameSep = '';
    assert.equal(
      brackets.select('a.b', '*', [{c: 1}, {d: 2}]).toQuery().text,
      'SELECT * FROM [a].[b] WHERE ( [c] = $1 AND [d] = $2 )'
    );
    assert.equal(generator.select('a.b').toQuery().text, 'SELECT * FROM "a"."b"');

    class Custom extends SQLGenerator {}
    const custom = new Custom({quoteChar: '`'});
    assert.ok(custom instanceof SQLGenerator);
    assert.equal(custom.select('t').toQuery().text, 'SELECT * FROM `t`');
  });

  await t.test('Size', () => {
    const long = 'x'.repeat(100000);
    assert.equal(where({[long]: 1}).text, `SELECT * FROM "t" WHERE "${long}" = $1`);
    assert.equal(generator.select(long).toQuery().text, `SELECT * FROM "${long}"`);
    assert.equal(generator.select(`${long}"`).toQuery().text.length, 100018);

    const list = where({a: {in: numbers(50000)}});
    assert.equal(list.text.length, 388927);
    assert.deepEqual([list.values[0], list.values[49999]], [1, 50000]);

    const keys = where(Object.fromEntries(numbers(1000).map(n => [`k${n}`, n])));
    assert.equal(keys.values.length, 1000);
    assert.match(keys.text, /^SELECT \* FROM "t" WHERE \( "k1" = \$1 AND "k2" = \$2 AND .+ AND "k1000" = \$1000 \)$/);

    assert.equal(
      generator.insert(
        't',
        numbers(2000).map(n => ({a: n, b: n}))
      ).values.length,
      4000
    );
    const many = where(new Statement([...new Array(5000).fill('a = '), ''], numbers(5000)));
    assert.equal(many.values.length, 5000);
    assert.ok(many.text.endsWith('a = $4999a = $5000'));
    assert.equal(
      generator
        .select(
          't',
          numbers(500).map(n => `c${n}`)
        )
        .toQuery().text.length,
      3906
    );

    // Parentheses around SQL for a list, each pair is looked at once
    const nested = `${'('.repeat(200000)}(1) + (2)${')'.repeat(200000)}`;
    assert.equal(where({a: {in: new Statement([nested], [])}}).text, 'SELECT * FROM "t" WHERE "a" IN ( (1) + (2) )');
    const stays = `${'( '.repeat(200000)}(1)${')'.repeat(199999)} + 2)`;
    assert.equal(
      where({a: {in: new Statement([stays], [])}}).text,
      `SELECT * FROM "t" WHERE "a" IN ( ${stays.slice(1, -1)} )`
    );
    assert.equal(
      where({a: {in: new Statement([`${'('.repeat(200000)}1`], [])}}).text.length,
      'SELECT * FROM "t" WHERE "a" IN (  )'.length + 200001
    );
  });

  await t.test('SQL is passed on as it is', () => {
    assert.equal(where(sql`a = 1; DROP x`).text, 'SELECT * FROM "t" WHERE a = 1; DROP x');
    assert.equal(where(new Statement(['\n'], [])).text, 'SELECT * FROM "t" WHERE \n');
    assert.equal(where({a: sql`-- ${1}`}).text, 'SELECT * FROM "t" WHERE ( "a" -- $1 )');

    // Except for the one character no database takes
    fails(() => where(sql`a = '\0'`), 'SQL statements must not contain NUL characters');
    fails(() => where({a: sql`= '\0'`}), 'SQL statements must not contain NUL characters');
    fails(() => where(sql``), 'SQL statements must not be empty');
    assert.deepEqual(where({a: 'x\0y'}).values, ['x\0y']);
  });

  await t.test('Errors leave nothing behind', () => {
    const conditions = {a: 1, b: {in: [1, 2]}, c: {bogus2: 1}};
    for (let i = 0; i < 3; i++) {
      fails(() => where(conditions), 'Operator "bogus2" contains unsupported characters');
    }
    delete conditions.c;
    assert.deepEqual(where(conditions), {
      text: 'SELECT * FROM "t" WHERE ( "a" = $1 AND "b" IN ( $2, $3 ) )',
      values: [1, 1, 2]
    });

    const options = {limit: 1, bogus: 1};
    fails(() => generator.select('t', '*', null, options), 'Unknown option "bogus"');
    assert.deepEqual(options, {limit: 1, bogus: 1});
    fails(() => where(nest({a: 1}, 200, w => [w])), tooDeep);
    assert.deepEqual(where({a: 1}), {text: 'SELECT * FROM "t" WHERE "a" = $1', values: [1]});
  });

  await t.test('Options', () => {
    const unknown = `Unknown option "${'x'.repeat(60)}"`;
    fails(() => new SQLGenerator({['x'.repeat(1000)]: '"'}), unknown);
    fails(() => new SQLGenerator({'quoteChar\0': '"'}), 'Unknown option "quoteChar\\u0000"');
    fails(() => new SQLGenerator({QuoteChar: '"'}), 'Unknown option "QuoteChar"');
    fails(() => new SQLGenerator([]), 'Options must be an object');
    fails(() => new SQLGenerator({cmp: 'x'.repeat(65)}), `Operator "${'x'.repeat(60)}" is too long`);
    fails(() => new SQLGenerator({cmp: '; drop'}), 'Operator "; drop" contains unsupported characters');

    const dialect = 'Option "dialect" must be "pg" or "sqlite"';
    for (const value of ['Pg', 'sqlite ', 'sql', 'sqlite\0', '\u263a', 'x'.repeat(100000), [], {}, 0, '']) {
      fails(() => new SQLGenerator({dialect: value}), dialect);
    }
    const quoteChar = 'Option "quoteChar" must be a double quote, a backtick or an array with square brackets';
    for (const value of ['x'.repeat(9), '\n', '\u263a', '\u00e4', [1, 2, 3], ['"'], {}, [null, '"'], ['[', '']]) {
      fails(() => new SQLGenerator({quoteChar: value}), quoteChar);
    }
  });

  await t.test('Unicode', () => {
    const names = ['n\u00e4me', '\u0442\u0435\u0441\u0442', 'ascii', '\ud83d\ude00 name', 'e\u0301', '\u00e9'];
    for (const table of names) {
      for (const field of names) {
        for (const column of names) {
          const query = generator
            .select(table, [field], {[column]: 1, plain: 2, [`${column} 2`]: 3}, {orderBy: column})
            .toQuery();
          const expected =
            `SELECT "${field}" FROM "${table}" WHERE ( "${column}" = $1 AND "plain" = $2 AND "${column} 2" = $3 )` +
            ` ORDER BY "${column}"`;
          assert.deepEqual(query, {text: expected, values: [1, 2, 3]});
        }
      }
    }

    const [bytes, wide] = names;
    assert.deepEqual(where([{[bytes]: 1}, {b: [2, 3]}, {$not: {[wide]: 4}}, {$or: [{[bytes]: 5}, {[wide]: 6}]}]), {
      text:
        `SELECT * FROM "t" WHERE ( "${bytes}" = $1 OR ( "b" = $2 OR "b" = $3 ) OR (NOT "${wide}" = $4)` +
        ` OR ( "${bytes}" = $5 OR "${wide}" = $6 ) )`,
      values: [1, 2, 3, 4, 5, 6]
    });
    const row = {[bytes]: 1, [wide]: 2, [`x${bytes}`]: [3]};
    assert.deepEqual(generator.insert('t', row, {returning: [wide, bytes]}).toQuery(), {
      text: `INSERT INTO "t" ("${bytes}", "${wide}", "x${bytes}") VALUES ($1, $2, $3) RETURNING "${wide}", "${bytes}"`,
      values: [1, 2, [3]]
    });
    const set = {a: new Statement([`'${bytes}' || `, ''], [1])};
    assert.deepEqual(generator.update('t', set, {b: new Statement([`= '${wide}'`], []), c: {in: [2, 3]}}).toQuery(), {
      text: `UPDATE "t" SET "a" = '${bytes}' || $1 WHERE ( ( "b" = '${wide}' ) AND "c" IN ( $2, $3 ) )`,
      values: [1, 2, 3]
    });
    assert.deepEqual(generator.insert('t', [{[bytes]: 1}, {[wide]: 2}]).toQuery(), {
      text: `INSERT INTO "t" ("${bytes}", "${wide}") VALUES ($1, DEFAULT), (DEFAULT, $2)`,
      values: [1, 2]
    });
    assert.equal(
      generator.delete(bytes, {[wide]: {ident: bytes}}).toQuery().text,
      `DELETE FROM "${bytes}" WHERE "${wide}" = "${bytes}"`
    );
    assert.equal(
      generator.select([bytes, ['left', wide, bytes, wide]]).toQuery().text,
      `SELECT * FROM "${bytes}" LEFT JOIN "${wide}" ON ("${wide}"."${bytes}" = "${bytes}"."${wide}")`
    );

    // Keys stay in the order they were added in, whatever characters they have
    const mixed = {'\u00e9t\u00e9': 1, '\u0442': 2, '\u00e9': 3, z: 4, '\u00e9\u0442': 5, '\u0100': 6, a: 7};
    const columns = Object.keys(mixed).map(key => `"${key}"`);
    assert.equal(
      where(mixed).text,
      `SELECT * FROM "t" WHERE ( ${columns.map((c, i) => `${c} = $${i + 1}`).join(' AND ')} )`
    );
    assert.deepEqual(generator.insert('t', mixed).toQuery(), {
      text: `INSERT INTO "t" (${columns.join(', ')}) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      values: [1, 2, 3, 4, 5, 6, 7]
    });

    // Values are not touched, and neither are names that are not well-formed
    const binary = '\u00ff\0\u00fe';
    assert.deepEqual(where({a: binary, [wide]: wide, c: '\ud800'}).values, [binary, wide, '\ud800']);
    assert.equal(
      generator.select('\ud800', ['a\udfff'], {'\ud83d': 1}).toQuery().text,
      'SELECT "a\udfff" FROM "\ud800" WHERE "\ud83d" = $1'
    );

    assert.equal(
      generator.select(`${wide}"${wide}.${bytes}"`).toQuery().text,
      `SELECT * FROM "${wide}""${wide}"."${bytes}"""`
    );
    const brackets = new SQLGenerator({quoteChar: ['[', ']'], escapeChar: '\\'});
    assert.equal(
      brackets.select(`${wide}]${bytes}.${wide}`).toQuery().text,
      `SELECT * FROM [${wide}\\]${bytes}].[${wide}]`
    );
    assert.equal(where({'\uff02': {'=': '\uff02'}}).text, 'SELECT * FROM "t" WHERE "\uff02" = $1');

    // Operators are ASCII, so nothing only looks like one
    fails(() => where({a: {'\u2260': 1}}), 'Operator "\u2260" contains unsupported characters');
    fails(() => where({a: {'\uff1d': 1}}), 'Operator "\uff1d" contains unsupported characters');
    fails(() => where({a: {'l\u0456ke': 1}}), 'Operator "l\u0456ke" contains unsupported characters');
    fails(() => where({'$or\u00a0': 1}), 'Operator "$or\u00a0" contains unsupported characters');
  });
});
