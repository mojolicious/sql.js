// Compares the generator with SQL::Abstract::XS, the Perl module its behaviour comes from, for statements nobody
// thought of. Use it together with scripts/corpus.js, which ports the tests of the Perl module, when a feature is
// ported or when the generator is changed in a way that should not change what it generates.
//
//   node scripts/compare.js [seed] [statements] [examples]
//
// It makes random statements, runs them through both, and does that once for every set of options below. The Perl
// module is expected to be built in ../sql-abstract-xs (perl Makefile.PL && make), or to be installed. That makes
// this a tool for development, it is not part of the tests.
//
// Not every difference is a mistake. These are intended, and counted but not shown:
//   - SQL that is combined with other conditions gets parentheses here
//   - Operators that exclude ("!=", "not like") need all values of an array to match here, and one of them in Perl
//   - With an empty "nameSep" a join here still has a table and a column, in Perl the two are quoted as one name
// Everything else is shown with examples, and makes the exit code 1.
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {sql, SQLGenerator} from '../src/sql.ts';

const start = Number(process.argv[2] ?? 1);
const count = Number(process.argv[3] ?? 20000);
const examples = Number(process.argv[4] ?? 2);

// Options of the generator, and the same for Perl
const CONFIGS = {
  default: [{}, ''],
  and: [{logic: 'and'}, "logic => 'and'"],
  like: [{cmp: 'like'}, "cmp => 'like'"],
  backtick: [{quoteChar: '`'}, "quote_char => '`'"],
  brackets: [{quoteChar: ['[', ']'], escapeChar: '\\'}, "quote_char => ['[', ']'], escape_char => '\\\\'"],
  sqlite: [{dialect: 'sqlite'}, "dialect => 'SQLite'"],
  bool: [{sqlTrue: sql`TRUE`, sqlFalse: sql`FALSE`}, "sqltrue => 'TRUE', sqlfalse => 'FALSE'"],
  whole: [{nameSep: ''}, "name_sep => ''"],
  all: [
    {logic: 'and', cmp: 'ilike', quoteChar: '`', dialect: 'sqlite', sqlTrue: sql`TRUE`, sqlFalse: sql`FALSE`},
    "logic => 'and', cmp => 'ilike', quote_char => '`', dialect => 'SQLite', sqltrue => 'TRUE', sqlfalse => 'FALSE'"
  ]
};

// One method call per line, answered with the statement and its values or with the exception as JSON
const PERL = String.raw`
use strict;
use warnings;
use JSON::PP;
use SQL::Abstract::XS;
my %options = (array_datatypes => 1, name_sep => '.', quote_char => '"', eval($ENV{COMPARE_OPTIONS}));
my $sql     = SQL::Abstract::XS->new(%options);
my $json = JSON::PP->new->canonical->allow_nonref;
while (my $line = <STDIN>) {
  chomp $line;
  my @r = eval "\$sql->$line";
  if (my $e = $@) { $e =~ s/ at \(eval.*//s; print $json->encode({error => $e}), "\n" }
  else            { my $s = shift @r; print $json->encode([$s, \@r]), "\n" }
}
`;
const XS = fileURLToPath(new URL('../../sql-abstract-xs/blib/', import.meta.url));

// Every value is a pair, what it is here and how it is written in Perl
let seed = start;
const rand = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0), Math.floor((seed / 4294967296) * n));
const pick = list => list[rand(list.length)];
const chance = percent => rand(100) < percent;
const S = (js, pl) => ({js, pl});
const columns = ['a', 'b', 'c', 't.d', 'e'];

function scalar() {
  if (chance(50)) {
    const n = rand(100);
    return S(n, String(n));
  }
  const s = pick(['x', 'y', 'sri%', 'foo bar']);
  return S(s, `'${s}'`);
}
function literal(templates) {
  const parts = pick(templates);
  const values = parts.slice(1).map(() => scalar());
  const js = sql(parts, ...values.map(v => v.js));
  const pl = values.length ? `\\['${parts.join('?')}', ${values.map(v => v.pl).join(', ')}]` : `\\'${parts[0]}'`;
  return S(js, pl);
}
const AFTER_COLUMN = [['> ', ''], ['IS NOT NULL'], ['BETWEEN ', ' AND ', ''], ['= now()']];
const EXPRESSION = [['now()'], ['', ' + ', ''], ['lower(', ')'], ['x']];
const CONDITION = [['x = ', ''], ['y IS NULL'], ['z > ', ' AND z < ', '']];
const PLAIN = [['now()'], ['x']];
const SUBQUERY = [
  ['SELECT id FROM s'],
  ['SELECT id FROM s WHERE z = ', ''],
  ['(SELECT id FROM s)'],
  [' ((SELECT ', ') + (1))']
];
const RANGE = [['', ' AND ', ''], ['1 AND 2']];

function list(n, make) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(make());
  return out;
}
const array = items =>
  S(
    items.map(i => i.js),
    `[${items.map(i => i.pl).join(', ')}]`
  );
function object(entries) {
  // Perl sorts keys, so they are inserted in that order here
  entries.sort((a, b) => (a.plKey < b.plKey ? -1 : a.plKey > b.plKey ? 1 : 0));
  const js = {};
  for (const e of entries) js[e.jsKey] = e.value.js;
  return S(js, `{${entries.map(e => `'${e.plKey}' => ${e.value.pl}`).join(', ')}}`);
}
function unique(n, make) {
  const seen = new Set(),
    out = [];
  for (let i = 0; i < n; i++) {
    const e = make();
    if (seen.has(e.plKey)) continue;
    seen.add(e.plKey);
    out.push(e);
  }
  return out;
}

const SPELLINGS = {
  like: ['like', 'LIKE', '$like'],
  not_like: ['notLike', 'not_like', 'NOT LIKE', '$notLike', 'not like'],
  ilike: ['ilike', 'ILIKE'],
  is_distinct_from: ['isDistinctFrom', 'is_distinct_from', 'IS DISTINCT FROM'],
  in: ['in', '$in', 'IN'],
  not_in: ['notIn', 'not_in', '$notIn', 'NOT IN'],
  between: ['between', '$between'],
  not_between: ['notBetween', 'not_between'],
  is: ['is', '$is'],
  is_not: ['isNot', 'is_not', '$isNot'],
  ident: ['ident', '$ident'],
  value: ['value', '$value'],
  and: ['and', '$and'],
  or: ['or', '$or']
};
const GENERIC = ['=', '!=', '<', '>', '<=', '<>', '@>', 'like', 'not_like', 'ilike', 'is_distinct_from'];
function opEntry(d) {
  const op = pick([
    ...GENERIC,
    ...GENERIC,
    'in',
    'not_in',
    'between',
    'not_between',
    'is',
    'is_not',
    'ident',
    'value',
    'and',
    'or'
  ]);
  const word = /^[a-z]/.test(op);
  const e = {plKey: word ? `-${op}` : op, jsKey: word ? pick(SPELLINGS[op]) : op};
  if (GENERIC.includes(op)) {
    const r = rand(100);
    if (r < 50) e.value = scalar();
    else if (r < 60) e.value = S(null, 'undef');
    else if (r < 75) e.value = array(list(rand(4), () => (chance(15) ? S(null, 'undef') : scalar())));
    else if (r < 85) {
      const col = pick(columns);
      e.value = S({$ident: col}, `{-ident => '${col}'}`);
    } else if (r < 90) {
      const a = array(list(2, scalar));
      e.value = S({$value: a.js}, `{-value => ${a.pl}}`);
    } else e.value = literal(EXPRESSION);
  } else if (op === 'in' || op === 'not_in') {
    const r = rand(100);
    e.value = r < 70 ? array(list(rand(4), scalar)) : r < 90 ? literal(SUBQUERY) : scalar();
  } else if (op === 'between' || op === 'not_between') {
    e.value = chance(80) ? array(list(2, () => (chance(80) ? scalar() : literal(EXPRESSION)))) : literal(RANGE);
  } else if (op === 'is' || op === 'is_not') e.value = S(null, 'undef');
  else if (op === 'ident') {
    const col = pick(columns);
    e.value = S(col, `'${col}'`);
  } else if (op === 'value') e.value = pick([scalar, () => array(list(2, scalar)), () => S(null, 'undef')])();
  else e.value = d < 3 && chance(60) ? array(list(1 + rand(3), () => columnElement(d + 1))) : operators(d + 1);
  return e;
}
const operators = d => object(unique(1 + rand(2), () => opEntry(d)));
function columnElement(d) {
  const r = rand(100);
  if (r < 55) return scalar();
  if (r < 70) return S(null, 'undef');
  return operators(d);
}
function columnValue(d) {
  const r = rand(100);
  if (r < 35) return scalar();
  if (r < 45) return S(null, 'undef');
  if (r < 60) return array(list(rand(4), () => columnElement(d + 1)));
  if (r < 90) return operators(d);
  return literal(AFTER_COLUMN);
}
function whereEntry(d) {
  if (d < 3 && chance(30)) {
    const op = pick(['and', 'or', 'not']);
    const value = op === 'not' ? where(d + 1) : chance(50) ? whereObject(d + 1) : whereArray(d + 1);
    return {plKey: `-${op}`, jsKey: `$${op}`, value};
  }
  const col = pick(columns);
  return {plKey: col, jsKey: col, value: columnValue(d)};
}
const whereObject = d => object(unique(rand(4), () => whereEntry(d)));
function whereArray(d) {
  return array(
    list(rand(4), () => {
      const r = rand(100);
      if (d >= 3 || r < 60) return whereObject(d + 1);
      if (r < 85) return whereArray(d + 1);
      return literal(CONDITION);
    })
  );
}
function where(d) {
  const r = rand(100);
  if (d >= 3 || r < 60) return whereObject(d);
  if (r < 85) return whereArray(d);
  return literal(CONDITION);
}
const maybeWhere = () => (chance(85) ? where(0) : S(undefined, 'undef'));
const nameOrLiteral = () => (chance(80) ? (c => S(c, `'${c}'`))(pick([...columns, '*', 'odd"name'])) : literal(PLAIN));
function names() {
  return chance(40) ? nameOrLiteral() : array(list(1 + rand(3), nameOrLiteral));
}
function order(d) {
  const r = rand(100);
  if (r < 40) return nameOrLiteral();
  if (d === 0 && r < 65) {
    const dir = pick(['asc', 'desc']);
    const v = chance(60) ? nameOrLiteral() : array(list(1 + rand(2), nameOrLiteral));
    return S({[dir]: v.js}, `{-${dir} => ${v.pl}}`);
  }
  if (d === 0) return array(list(rand(4), () => order(1)));
  return nameOrLiteral();
}
function options(kinds) {
  const js = {},
    pl = [];
  const add = (jsKey, plKey, v) => {
    js[jsKey] = v.js;
    pl.push(`${plKey} => ${v.pl}`);
  };
  for (const kind of kinds) {
    if (!chance(35)) continue;
    if (kind === 'groupBy')
      add('groupBy', 'group_by', chance(80) ? array(list(1 + rand(2), nameOrLiteral)) : literal(PLAIN));
    if (kind === 'having') add('having', 'having', chance(50) ? literal(CONDITION) : whereObject(2));
    if (kind === 'orderBy') add('orderBy', 'order_by', order(0));
    if (kind === 'limit') add('limit', 'limit', S(10, '10'));
    if (kind === 'offset') add('offset', 'offset', S(20, '20'));
    if (kind === 'for') add('for', 'for', chance(50) ? S('update', `'update'`) : literal([['UPDATE SKIP LOCKED']]));
    if (kind === 'returning') add('returning', 'returning', names());
    if (kind === 'onConflict') {
      const r = rand(100);
      const target = chance(50) ? S('a', `'a'`) : array(list(1 + rand(2), nameOrLiteral));
      add(
        'onConflict',
        'on_conflict',
        r < 30
          ? S('nothing', 'undef')
          : r < 50
            ? literal([['(a) DO NOTHING'], ['(a) DO UPDATE SET b = ', '']])
            : array([target, data()])
      );
    }
  }
  return pl.length || chance(50) ? S(js, `{${pl.join(', ')}}`) : S(undefined, 'undef');
}
function dataValueOf() {
  const r = rand(100);
  if (r < 50) return scalar();
  if (r < 60) return S(null, 'undef');
  if (r < 75) return literal(EXPRESSION);
  if (r < 88) return array(list(rand(3), scalar));
  return S({in: [1, 2], $or: 'x'}, `{'in' => [1, 2], '$or' => 'x'}`);
}
const data = (cols = columns) =>
  object(
    unique(1 + rand(3), () => {
      const c = pick(cols);
      return {plKey: c, jsKey: c, value: dataValueOf()};
    })
  );
function rows() {
  // The first row has all columns, so the order they are first seen in is the sorted one
  const cols = ['a', 'b', 'c'].slice(0, 1 + rand(3));
  const first = object(cols.map(c => ({plKey: c, jsKey: c, value: dataValueOf()})));
  return array([first, ...list(rand(3), () => data(cols))]);
}
function table() {
  const r = rand(100);
  if (r < 50) return S('t', `'t'`);
  if (r < 60) return literal([['t AS x']]);
  if (r < 70) return array([S('t', `'t'`), S('u', `'u'`)]);
  const joins = list(1 + rand(2), () => {
    const pairs = list(1 + rand(2), () => [pick(['x', 'u.x', 'k']), pick(['y', 't.y', 'u.k'])]);
    const type = pick([null, null, 'left', 'right outer']);
    const js = [...(type ? [type] : []), 'u', ...pairs.flat()];
    const pl = `[${type ? `'-${type}', ` : ''}'u', ${pairs.map(p => `'${p[0]}' => '${p[1]}'`).join(', ')}]`;
    return S(js, pl);
  });
  return array([S('t', `'t'`), ...joins]);
}
function fields() {
  const r = rand(100);
  if (r < 30) return S(undefined, 'undef');
  if (r < 45) return S('*', `'*'`);
  return array(
    list(1 + rand(3), () => (chance(25) ? array([nameOrLiteral(), S('alias', `'alias'`)]) : nameOrLiteral()))
  );
}
function statement() {
  const r = rand(100);
  if (r < 55) {
    const a = [table(), fields(), maybeWhere(), options(['groupBy', 'having', 'orderBy', 'limit', 'offset', 'for'])];
    return {method: 'select', a};
  }
  if (r < 70)
    return {
      method: 'insert',
      a: [
        S('t', `'t'`),
        chance(70) ? data() : chance(70) ? rows() : literal(SUBQUERY),
        options(['onConflict', 'returning'])
      ]
    };
  if (r < 85) return {method: 'update', a: [S('t', `'t'`), data(), maybeWhere(), options(['returning'])]};
  return {method: 'delete', a: [S('t', `'t'`), maybeWhere(), options(['returning'])]};
}

function runPerl(cases, perlOptions) {
  const input = cases.map(c => `${c.method}(${c.a.map(x => x.pl).join(', ')})`).join('\n') + '\n';
  const env = {...process.env, COMPARE_OPTIONS: perlOptions};
  const output = execFileSync('perl', [`-I${XS}lib`, `-I${XS}arch`, '-e', PERL], {env, input, maxBuffer: 1 << 30});
  return output.toString().trim().split('\n');
}

// Values as strings, and the keys of objects in one order, which is how they come back from Perl
function flat(value) {
  if (Array.isArray(value)) return value.map(flat);
  if (value === null || typeof value !== 'object') return value === null ? null : String(value);
  return Object.fromEntries(
    Object.entries(value)
      .sort()
      .map(([k, v]) => [k, flat(v)])
  );
}

// Perl has two spaces between some clauses, and no parentheses around SQL
const spaces = text => text.replace(/ {2}/g, ' ');
const bare = text => spaces(text).replace(/\( | \)/g, '');
const anyLogic = text => bare(text).replaceAll(' OR ', ' AND ');
const EXCLUDING = /"(!=|<>|not|is_distinct_from)|'-?(!=|<>|not_like|is_distinct_from)' => \[/i;

// The name of an intended difference, or what is wrong
function difference(options, c, expected, got) {
  if (expected.error !== undefined) {
    return {wrong: `perl only fails: ${expected.error.replace(/".*?"|'.*?'/g, '…')}`};
  }
  if (got.error !== undefined) {
    return {wrong: `js only fails: ${got.error.replace(/".*?"/g, '…')}`};
  }

  if (JSON.stringify(flat(expected[1])) !== JSON.stringify(flat(got[1]))) return {wrong: 'different values'};
  if (spaces(expected[0]) === got[0]) return {};
  if (bare(expected[0]) === bare(got[0])) return {intended: 'parentheses'};

  const source = JSON.stringify(c.a.map(x => x.js)) + c.a.map(x => x.pl).join();
  if (EXCLUDING.test(source) && anyLogic(expected[0]) === anyLogic(got[0])) return {intended: 'excluding'};
  if (options.nameSep === '' && expected[0].includes(' JOIN ')) return {intended: 'join'};
  return {wrong: 'different SQL'};
}

function compare(name, options, perlOptions) {
  seed = start;
  const cases = list(count, statement);
  const perl = runPerl(cases, perlOptions);
  const generator = new SQLGenerator(options);

  const counts = {identical: 0, rejected: 0, intended: 0};
  const wrong = {};
  cases.forEach((c, i) => {
    const expected = JSON.parse(perl[i]);
    let got;
    try {
      const query = generator[c.method](...c.a.map(x => x.js)).toQuery({placeholder: '?'});
      got = [query.text, query.values];
    } catch (error) {
      got = {error: error.message};
    }
    if (expected.error !== undefined && got.error !== undefined) return counts.rejected++;

    const result = difference(options, c, expected, got);
    if (result.wrong === undefined) return result.intended === undefined ? counts.identical++ : counts.intended++;
    (wrong[result.wrong] ??= []).push({perl: `${c.method}(${c.a.map(x => x.pl).join(', ')})`, expected, got});
  });

  const unexpected = Object.values(wrong).reduce((sum, items) => sum + items.length, 0);
  console.log(
    `${name}: ${cases.length} statements, ${counts.identical} identical, ${counts.intended} with intended` +
      ` differences, ${counts.rejected} rejected by both, ${unexpected} unexpected`
  );
  for (const [kind, items] of Object.entries(wrong)) {
    console.log(`\n  ${items.length} x ${kind}`);
    for (const item of items.slice(0, examples)) {
      console.log(
        `    ${item.perl}\n      perl: ${JSON.stringify(item.expected)}\n      js:   ${JSON.stringify(item.got)}`
      );
    }
  }
  return unexpected;
}

let unexpected = 0;
for (const [name, [options, perlOptions]] of Object.entries(CONFIGS)) unexpected += compare(name, options, perlOptions);
process.exitCode = unexpected === 0 ? 0 : 1;
