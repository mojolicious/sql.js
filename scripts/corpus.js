// Ports the tests of SQL::Abstract::XS, the Perl module the behaviour of the generator comes from. Use it when a feature
// is ported, or when the generator is changed.
//
//   node scripts/corpus.js        show every difference from the Perl module that is not in the tests yet
//   node scripts/corpus.js pin    write test/support/corpus.js, which is what test/corpus.js runs
//
// xt/corpus.pl of the Perl module has every statement its own tests are made of. Each one is translated to the
// notation used here and run through both generators, two of the sections with more than the default options. The
// Perl module is expected to be built in ../sql-abstract-xs (perl Makefile.PL && make).
//
// The two are meant to do the same. Where they do not, there has to be a reason, and the reasons there are have a
// name and a sentence below: a difference that fits none of them is a mistake, is always shown, and cannot be written
// to the tests. One that fits is kept in the tests with its reason and with what the Perl module does as "original",
// which makes test/support/corpus.js the list of all differences. It is shown once, when it is new, to be read before
// it is kept with "pin". Statements that cannot be written in the notation used here are left out and counted.
import {execFileSync} from 'node:child_process';
import {existsSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {sql, SQLGenerator, Statement} from '../src/sql.ts';
import {format, resolveConfig} from 'prettier';

const XS = fileURLToPath(new URL('../../sql-abstract-xs/', import.meta.url));
const DATA = fileURLToPath(new URL('../test/support/corpus.js', import.meta.url));
const pin = process.argv[2] === 'pin';

// Sets of options, as they are written here and in Perl. Sections that are not listed only use the default.
const DEFAULT = ['default', {}, ''];
const SETS = {
  '08-options': [
    ['and like', {logic: 'and', cmp: 'like'}, "logic => 'and', cmp => 'like'"],
    ['and not like', {logic: 'and', cmp: 'notLike'}, "logic => 'AND', cmp => 'NOT LIKE'"],
    ['or !=', {logic: 'or', cmp: '!='}, "logic => 'or', cmp => '!='"],
    ['<', {cmp: '<'}, "cmp => '<'"],
    ['bool', {sqlTrue: sql`TRUE`, sqlFalse: sql`FALSE`}, "sqltrue => 'TRUE', sqlfalse => 'FALSE'"],
    ['sqlite', {dialect: 'sqlite'}, "dialect => 'SQLite'"]
  ],
  '09-quoting': [
    ['backtick', {quoteChar: '`'}, "quote_char => '`'"],
    ['brackets', {quoteChar: ['[', ']']}, "quote_char => ['[', ']']"],
    ['backslash', {escapeChar: '\\'}, "escape_char => '\\\\'"],
    ['whole', {nameSep: ''}, "name_sep => ''"]
  ]
};
const ALL = [DEFAULT, ...Object.values(SETS).flat()];

// Every statement of the corpus with its arguments, and what it generates with each set of options
const PERL = String.raw`
use strict;
use warnings;
use JSON::PP;
use Scalar::Util qw(blessed);
use SQL::Abstract::XS;

package Recorder {
  sub new { bless {}, shift }
  for my $method (qw(select insert update delete where values)) {
    no strict 'refs';
    *{$method} = sub { shift; [$method, @_] };
  }
}

# Data with a tag for everything JSON does not have
sub tagged {
  my $v = shift;
  return undef unless defined $v;
  return {x => 'object'} if blessed $v;
  return {a => [map { tagged($_) } @$v]} if ref $v eq 'ARRAY';
  return {h => [map { [$_, tagged($v->{$_})] } sort keys %$v]} if ref $v eq 'HASH';
  return {s => $$v} if ref $v eq 'SCALAR';
  return {r => [map { tagged($_) } @{$$v}]} if ref $v eq 'REF' && ref $$v eq 'ARRAY';
  return {x => ref $v} if ref $v;
  return $v =~ /^(?:0|-?[1-9]\d{0,8})$/ ? 0 + $v : "$v";
}

my $corpus   = do $ENV{CORPUS} or die $@ || $!;
my $json     = JSON::PP->new->canonical->ascii->allow_nonref;
my @sets     = map { {array_datatypes => 1, name_sep => '.', quote_char => '"', eval $_} }
  @{$json->decode($ENV{CORPUS_SETS})};
my $recorder = Recorder->new;
for my $section (@{$corpus->{sections}}) {
  for my $case (@{$section->[1]}) {
    my $code = $case->{code};
    my $call = eval "\$recorder->$code";
    die "$code: $@" if $@;
    my @results;
    for my $set (@sets) {
      my $sql = SQL::Abstract::XS->new(%$set);
      my @r   = eval "\$sql->$code";
      if (my $e = $@) { $e =~ s/ at \(eval.*//s; push @results, {error => $e} }
      else            { push @results, tagged(\@r) }
    }
    print $json->encode({section => $section->[0], code => $code, call => tagged($call), results => \@results}),
      "\n";
  }
}
`;

class Unportable extends Error {}

const isTag = (v, tag) => v !== null && typeof v === 'object' && tag in v;
const isLiteral = v => isTag(v, 's') || isTag(v, 'r');

function literal(v) {
  const [text, ...binds] = v.r ?? [v.s];
  if (typeof text !== 'string') throw new Unportable('literal SQL that is not a string');
  const parts = text.split('?');
  if (parts.length - 1 !== binds.length) throw new Unportable('literal SQL with the wrong number of values');
  return new Statement(parts, binds.map(data));
}

function object(pairs, key, value) {
  const result = {};
  const keys = [];
  for (const [k, v] of pairs) {
    const name = key(k);
    keys.push(name);
    result[name] = value(v, name);
  }
  if (Object.keys(result).join('\0') !== keys.join('\0'))
    throw new Unportable('keys that JavaScript puts in another order');
  return result;
}

// Values, which are never taken apart
function data(v) {
  if (v === null || typeof v !== 'object') return v;
  if (isLiteral(v)) return literal(v);
  if (isTag(v, 'a')) return v.a.map(data);
  if (isTag(v, 'h')) return object(v.h, k => k, data);
  throw new Unportable(`a value that is ${v.x === 'object' ? 'an object' : `a ${v.x} reference`}`);
}

const dollar = k => (k.length > 1 && k.startsWith('-') ? `$${k.slice(1)}` : k);
const isPrefix = v => typeof v === 'string' && /^-(?:and|or)$/i.test(v);

// Conditions, where "-and" is "$and". In an array a string is the key for what follows it, as if it were an object
// with one key.
function conditions(v) {
  if (v === null || typeof v !== 'object') return v;
  if (isLiteral(v)) return literal(v);
  if (isTag(v, 'h')) return object(v.h, dollar, (value, k) => (k.startsWith('$') ? logic(k, value) : column(value)));
  if (!isTag(v, 'a')) return data(v);

  const result = [];
  for (let i = 0; i < v.a.length; i++) {
    const element = v.a[i];
    if (element === null || typeof element === 'object') {
      result.push(conditions(element));
    } else {
      if (i + 1 === v.a.length) throw new Unportable('an array of conditions that ends with a key');
      const k = dollar(String(element));
      const value = v.a[++i];
      result.push({[k]: k.startsWith('$') ? logic(k, value) : column(value)});
    }
  }
  return result;
}

// What follows "$and", "$or" and "$not" are conditions, and everything else is what follows a column
function logic(k, v) {
  if (/^\$(?:and|or|not)$/i.test(k)) return conditions(v);
  return k === '$value' ? data(v) : column(v);
}

// What a column is compared with: [-and => ...] is {and: [...]}, and there is nothing like it for other operators
function column(v, operator) {
  if (v === null || typeof v !== 'object') return v;
  if (isLiteral(v)) return literal(v);
  if (isTag(v, 'h')) return object(v.h, dollar, (value, k) => (k === '$value' ? data(value) : column(value, k)));
  if (!isTag(v, 'a')) return data(v);
  if (typeof v.a[0] === 'string' && /^-(?:and|or)\s+$/i.test(v.a[0])) {
    throw new Unportable('a list of values that starts with "-and" or "-or" and a line break');
  }
  if (!isPrefix(v.a[0])) return v.a.map(element => column(element));

  if (operator !== undefined && !/^\$(?:and|or)$/i.test(operator)) {
    throw new Unportable('a list of values for an operator that starts with "-and" or "-or"');
  }
  return {[v.a[0].slice(1).toLowerCase()]: v.a.slice(1).map(element => column(element))};
}

// Perl has no numbers, a name is always a string
const named = v => (typeof v === 'number' ? String(v) : data(v));

function names(v) {
  return isTag(v, 'a') ? v.a.map(names) : named(v);
}

// A string that is not in an array is SQL in Perl
function fields(v) {
  if (typeof v === 'string' && v !== '*' && v !== '') return new Statement([v], []);
  return names(v);
}

// "-left" is "left"
function tables(v) {
  if (!isTag(v, 'a')) return named(v);
  return v.a.map(table => {
    if (!isTag(table, 'a')) return named(table);
    const join = table.a.map(named);
    if (typeof join[0] === 'string' && join[0].startsWith('-')) join[0] = join[0].slice(1);
    return join;
  });
}

function order(v) {
  if (isTag(v, 'a')) return v.a.map(order);
  if (isTag(v, 'h')) return object(v.h, k => (/^-(?:asc|desc)$/i.test(k) ? k.slice(1).toLowerCase() : k), order);
  return named(v);
}

function conflict(v) {
  if (v === null) return 'nothing';
  if (!isTag(v, 'a') || v.a.length !== 2) return data(v);
  return [names(v.a[0]), values(v.a[1])];
}

const OPTIONS = {group_by: 'groupBy', on_conflict: 'onConflict', order_by: 'orderBy'};
const OPTION_VALUES = {groupBy: names, having: conditions, onConflict: conflict, orderBy: order, returning: names};

// What to order by can be the fourth argument itself in Perl
function options(v, method) {
  if (v === null) return v;
  const isOrder = isTag(v, 'h') && v.h.length > 0 && v.h.every(([k]) => k.startsWith('-'));
  if (isOrder && method !== 'select') throw new Unportable('what to order by for a method other than "select"');
  if (!isTag(v, 'h') || isOrder) return method === 'select' ? {orderBy: order(v)} : data(v);
  return object(
    v.h,
    k => OPTIONS[k] ?? k,
    (value, k) => (OPTION_VALUES[k] ?? data)(value)
  );
}

// Rows and values to set. {-value => ...} is how Perl says that something is a value, which it always is here.
function values(v) {
  if (isTag(v, 'a')) return v.a.map(values);
  if (!isTag(v, 'h')) return data(v);
  const isValue = x => isTag(x, 'h') && x.h.length === 1 && x.h[0][0] === '-value';
  return object(
    v.h,
    k => k,
    x => data(isValue(x) ? x.h[0][1] : x)
  );
}

const ARGUMENTS = {
  select: [tables, fields, conditions, options],
  insert: [named, values, options],
  update: [named, values, conditions, options],
  delete: [named, conditions, options]
};

function translate(call) {
  const [method, ...args] = call.a;
  if (ARGUMENTS[method] === undefined) throw new Unportable(`the method "${method}"`);
  if (args.length > ARGUMENTS[method].length) throw new Unportable('more arguments than there are');
  return [method, args.map((arg, i) => ARGUMENTS[method][i](arg, method))];
}

// What Perl gives back, as it would be here
function plain(v) {
  if (v === null || typeof v !== 'object') return v;
  if (isTag(v, 'a')) return v.a.map(plain);
  if (isTag(v, 'h')) return Object.fromEntries(v.h.map(([k, x]) => [k, plain(x)]));
  return isLiteral(v) ? literal(v) : `<${v.x}>`;
}

// JavaScript for a value, in ASCII
const ascii = text => text.replace(/[^\x20-\x7e]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
function show(v) {
  if (v === undefined) return 'undefined';
  if (v instanceof Statement) {
    const text = v.parts.map(part => ascii(part.replace(/[\\`]|\$\{/g, '\\$&')));
    return `sql\`${text.reduce((all, part, i) => `${all}\${${show(v.values[i - 1])}}${part}`)}\``;
  }
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
  if (v !== null && typeof v === 'object') {
    return `{${Object.entries(v)
      .map(([k, x]) => `${/^[a-z_$][\w$]*$/i.test(k) ? k : ascii(JSON.stringify(k))}: ${show(x)}`)
      .join(', ')}}`;
  }
  return ascii(JSON.stringify(v));
}

// Values with everything as a string and the keys of objects in one order, which is how they come back from Perl
function flat(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map(flat);
  if (v instanceof Statement) return show(v);
  if (typeof v !== 'object') return String(v);
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map(k => [k, flat(v[k])])
  );
}

// Perl has two spaces between some clauses
const spaces = text => text.replace(/ {2,}/g, ' ').trim();

// Why the generator does something else than the Perl module. Each of these was decided, none of them just happened,
// and a new one is to be decided the same way before it is added here and to "Coming from SQL::Abstract" in the
// tutorial.
const REASONS = {
  functions:
    'Keys never call functions, so "-lower", "-bool" and "-nest" are unknown, and no word is special for a column',
  json: 'There is no "-json", objects are values, and encoding them is up to the database driver',
  parentheses: 'SQL that is combined with other conditions gets parentheses, so it keeps its meaning',
  excluding: 'An operator that excludes has to match all values of an array, and not one of them',
  joins: 'Joins follow the first table, also if there are more tables, and with every "nameSep"',
  rows: 'Rows to insert are objects, a list of values without columns could not be told from them',
  names: 'Names are strings: a number is not a name, and an empty string is not the same as nothing',
  operators: 'An operator is a word or made of symbols, nothing else can be part of a key',
  notation: 'Written differently: SQL for fields, join types without "-", no names and values in turns in an array'
};

const bare = text => spaces(text).replace(/\( | \)/g, '');
const positive = text =>
  bare(text).replaceAll(' AND ', ' OR ').replaceAll(' IS NOT NULL', ' IS NULL').replaceAll('1=1', '0=1');

// The reason for a difference, if there is one
function reason(code, options, perl, here) {
  const error = here.error ?? '';
  const theirs = perl.error ?? '';
  if (code.includes('-json')) return 'json';
  if (error.startsWith('Unknown operator') || theirs.endsWith('is not supported for columns')) return 'functions';
  if (error === 'Rows to insert must all be objects' || error === 'No values to insert') return 'rows';
  if (error.startsWith('Names must ')) return 'names';
  if (error.endsWith('contains unsupported characters')) return 'operators';
  if (
    error.startsWith('Conditions must be ') ||
    /^(?:Fields must be|Join type must be|Column names that)/.test(theirs)
  ) {
    return 'notation';
  }
  if (perl.sql === undefined || here.sql === undefined) return undefined;

  if (isDeepStrictEqual(flat(perl.values), flat(here.values)) === false) return undefined;
  if (bare(perl.sql) === bare(here.sql)) return 'parentheses';
  if (perl.sql.includes(' JOIN ')) return 'joins';
  if (/!=|<>|not[_ ]like/i.test(code + options) && positive(perl.sql) === positive(here.sql)) return 'excluding';
  return here.sql.includes('"0"') && perl.sql.includes('"0"') === false ? 'names' : undefined;
}

// What the Perl module does, if that is something else
function original(expected, got) {
  if (expected.error !== undefined) return got.error === undefined ? {error: expected.error} : undefined;

  const [text, ...values] = expected.a.map(plain);
  const same =
    got.error === undefined && spaces(text) === spaces(got.sql) && isDeepStrictEqual(flat(values), flat(got.values));
  return same === true ? undefined : {sql: text, values};
}

function generate(options, method, args) {
  try {
    const query = new SQLGenerator(options)[method](...args).toQuery({placeholder: '?'});
    return {sql: query.text, values: query.values};
  } catch (error) {
    return {error: error.message};
  }
}

// The tests there are now, by section and statement
async function pinned() {
  const known = new Map();
  if (existsSync(DATA) === false) return known;
  for (const section of (await import(DATA)).default) {
    for (const c of section.cases) {
      const {sql, values, error, original, reason} = c;
      known.set(`${section.title}\0${c.perl}`, {sql, values, error, original, reason});
    }
  }
  return known;
}

const env = {...process.env, CORPUS: `${XS}xt/corpus.pl`, CORPUS_SETS: JSON.stringify(ALL.map(set => set[2]))};
const output = execFileSync('perl', [`-I${XS}blib/lib`, `-I${XS}blib/arch`, '-e', PERL], {env, maxBuffer: 1 << 30});
const sections = {};
for (const line of output.toString().trim().split('\n')) {
  const c = JSON.parse(line);
  (sections[c.section] ??= []).push(c);
}

const known = await pinned();
const counts = {same: 0, known: 0, fresh: 0, wrong: 0};
const reasons = {};
const skipped = {};
const tests = [];
for (const [name, cases] of Object.entries(sections)) {
  for (const set of [DEFAULT, ...(SETS[name] ?? [])]) {
    const title = set === DEFAULT ? name : `${name}, ${set[0]}`;
    const lines = [];
    for (const c of cases) {
      let method, args;
      try {
        [method, args] = translate(c.call);
      } catch (error) {
        if (!(error instanceof Unportable)) throw error;
        if (set === DEFAULT) (skipped[error.message] ??= []).push(c.code);
        continue;
      }

      const got = generate(set[1], method, args);
      const differs = original(c.results[ALL.indexOf(set)], got);
      const js = `g.${method}(${args.map(show).join(', ')})`;
      const why = differs === undefined ? undefined : reason(c.code, set[2], differs, got);
      const test = {...got, ...(differs === undefined ? {} : {original: differs, reason: why})};
      lines.push(`{perl: ${show(c.code)}, js: g => ${js}, ${show(test).slice(1)}`);
      if (differs === undefined) {
        counts.same++;
        continue;
      }

      const now = {sql: got.sql, values: got.values, error: got.error, original: differs, reason: why};
      if (why === undefined) counts.wrong++;
      else if (isDeepStrictEqual(known.get(`${title}\0${c.code}`), now)) counts.known++;
      else counts.fresh++;
      if (why !== undefined) reasons[why] = (reasons[why] ?? 0) + 1;
      if (why !== undefined && isDeepStrictEqual(known.get(`${title}\0${c.code}`), now)) continue;
      const what = why === undefined ? 'NO REASON' : `new, ${why}`;
      console.log(`${title}: ${c.code} (${what})\n  js:   ${js}\n  perl: ${show(differs)}\n  here: ${show(got)}\n`);
    }
    if (lines.length === 0) continue;
    tests.push(`{title: ${show(title)}, options: ${show(set[1])}, cases: [\n${lines.join(',\n')}\n]}`);
  }
}

console.log(
  `${counts.same + counts.known + counts.fresh + counts.wrong} statements, ${counts.same} like the Perl module,` +
    ` ${counts.known} different for a reason and in the tests, ${counts.fresh} different for a reason and new,` +
    ` ${counts.wrong} different for no reason`
);
for (const [name, count] of Object.entries(reasons)) console.log(`  ${String(count).padStart(3)} x ${REASONS[name]}`);
for (const [why, codes] of Object.entries(skipped)) console.log(`  left out, ${codes.length} x ${why}`);

if (counts.wrong > 0) {
  process.exitCode = 1;
} else if (pin === true) {
  const source =
    '// Generated by scripts/corpus.js from the tests of SQL::Abstract::XS, do not edit\n' +
    `import {sql} from '../../src/sql.ts';\n\nexport default [\n${tests.join(',\n')}\n];\n`;
  writeFileSync(DATA, await format(source, {...(await resolveConfig(DATA)), filepath: DATA}));
  console.log(`Wrote ${DATA}`);
} else if (counts.fresh > 0) {
  process.exitCode = 1;
}
