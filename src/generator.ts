import {Statement} from './statement.ts';

// Options of a generator, checked once and in the form the generator needs them
interface Config {
  close: string;
  cmp: string;
  escape: string;
  excludes: boolean;
  open: string;
  or: boolean;
  sep: string;
  sqlFalse: Statement | undefined;
  sqlTrue: Statement | undefined;
  sqlite: boolean;
}

interface Context {
  config: Config;
  depth: number;
  steps: number;
  values: any[];
}

interface GeneratorOptions {
  cmp?: string;
  dialect?: 'pg' | 'sqlite';
  escapeChar?: string;
  logic?: 'and' | 'or';
  nameSep?: '.' | '';
  quoteChar?: '"' | '`' | ['[', ']'];
  sqlFalse?: Statement;
  sqlTrue?: Statement;
}

interface ReturningOptions {
  returning?: any;
}

interface InsertOptions extends ReturningOptions {
  onConflict?: any;
}

interface SelectOptions {
  for?: any;
  groupBy?: any;
  having?: any;
  limit?: any;
  offset?: any;
  orderBy?: any;
}

// Circular data ends here and not in a stack overflow
const MAX_DEPTH = 100;

// Data that uses the same array in many places is small and not deep, but can ask for any amount of work
const MAX_STEPS = 16_000_000;

// What PostgreSQL takes at most
const MAX_VALUES = 65535;

const MAX_OPERATOR = 64;

// Stands for a placeholder until the statement is complete, it cannot be part of valid SQL
const PLACEHOLDER = '\0';

const NULL = 0;
const VALUE = 1;
const OBJECT = 2;
const ARRAY = 3;
const SQL = 4;

const NONE: Record<string, any> = Object.freeze({});
const GENERATOR_OPTIONS = ['cmp', 'dialect', 'escapeChar', 'logic', 'nameSep', 'quoteChar', 'sqlFalse', 'sqlTrue'];
const INSERT_OPTIONS = ['onConflict', 'returning'];
const RETURNING_OPTIONS = ['returning'];
const SELECT_OPTIONS = ['for', 'groupBy', 'having', 'limit', 'offset', 'orderBy'];

// Operators that do more than compare a column with a value
const SPECIAL = ['and', 'between', 'ident', 'in', 'is', 'is_not', 'not', 'not_between', 'not_in', 'or', 'value'];

// A column has a letter, a digit or an underscore somewhere in its name
const COLUMN = /[\w\u0080-\uffff]/;

// Operators that can be compared with null: "like", "rlike", "is like" and "is rlike", and the same with "not"
const LIKE = /^(?:is_)?r?like$/;
const NOT_LIKE = /^(?:is_)?not_r?like$/;

// An operator is made of words or of symbols, so a key can never bring quotes, parentheses, numbers or names along
// and be more than an operator. These are the characters PostgreSQL has for operators.
const SYMBOLS = /^[-+*/<>=~!@#%^&|`?]+$/;
const WORDS = /^[a-z]+(?:_[a-z]+)*$/;

/**
 * SQL generator class.
 */
export class SQLGenerator {
  _config: Config;

  constructor(options?: GeneratorOptions) {
    this._config = configure(options);
  }

  /**
   * Generate `DELETE` statement.
   */
  delete(table: any, where?: any, options?: ReturningOptions): Statement {
    const c = {config: this._config, depth: 0, steps: 0, values: []};
    const o = checkOptions(options, RETURNING_OPTIONS);
    return finish(
      c,
      `DELETE FROM ${nameOrSQL(c, table)}${conditionsClause(c, 'WHERE', where)}${returningClause(c, o.returning)}`
    );
  }

  /**
   * Generate `INSERT` statement.
   */
  insert(table: any, data: any, options?: InsertOptions): Statement {
    const c = {config: this._config, depth: 0, steps: 0, values: []};
    const o = checkOptions(options, INSERT_OPTIONS);
    const text = `INSERT INTO ${nameOrSQL(c, table)}${insertData(c, data)}`;
    return finish(c, text + conflictClause(c, o.onConflict) + returningClause(c, o.returning));
  }

  /**
   * Generate `SELECT` statement.
   */
  select(table: any, fields?: any, where?: any, options?: SelectOptions): Statement {
    const c = {config: this._config, depth: 0, steps: 0, values: []};
    const o = checkOptions(options, SELECT_OPTIONS);

    let text = `SELECT ${selectFields(c, fields)} FROM ${selectTables(c, table)}${conditionsClause(c, 'WHERE', where)}`;
    if (o.groupBy != null) text += ` GROUP BY ${groupBy(c, o.groupBy)}`;
    if (o.having != null) {
      const having = conditionsClause(c, 'HAVING', o.having);
      if (having === '') throw new Error('having must not be empty');
      text += having;
    }
    if (o.orderBy != null) {
      const order = orderBy(c, o.orderBy, '', 0);
      if (order !== '') text += ` ORDER BY ${order}`;
    }

    // SQLite has no OFFSET without a LIMIT, and a negative one means that there is none
    if (o.limit != null) text += ` LIMIT ${number(c, o.limit, 'limit')}`;
    else if (o.offset != null && c.config.sqlite === true) text += ' LIMIT -1';
    if (o.offset != null) text += ` OFFSET ${number(c, o.offset, 'offset')}`;
    if (o.for != null) text += forClause(c, o.for);

    return finish(c, text);
  }

  /**
   * Generate `UPDATE` statement.
   */
  update(table: any, set: any, where?: any, options?: ReturningOptions): Statement {
    const c = {config: this._config, depth: 0, steps: 0, values: []};
    const o = checkOptions(options, RETURNING_OPTIONS);
    const text = `UPDATE ${nameOrSQL(c, table)} SET ${assignments(c, set)}`;
    return finish(c, text + conditionsClause(c, 'WHERE', where) + returningClause(c, o.returning));
  }
}

// A condition that is always true, for a column that still has to be a valid name. Checking a name that is not
// written is work too.
function always(c: Context, column: string): string {
  work(c, column.length);
  name(c, column);
  return c.config.sqlTrue === undefined ? '1=1' : embed(c, c.config.sqlTrue);
}

function arrayConditions(c: Context, array: any[], useOr: boolean): string {
  let text = '';
  let defined = 0;

  for (const element of array) {
    work(c, 1);
    const kind = kindOf(element);
    if (kind === NULL || kind === VALUE) throw new Error('Conditions must be objects, arrays or SQL statements');

    const sql = kind === ARRAY && element.length === 0 ? undefined : conditions(c, element);
    if (sql !== undefined) defined++;
    if (sql) text += text === '' ? sql : logic(useOr) + sql;
  }

  // Parentheses depend on how many elements turned into something, even if it was nothing but an empty part
  return defined > 1 && text !== '' ? `( ${text} )` : text;
}

function assignments(c: Context, set: any): string {
  if (kindOf(set) !== OBJECT) throw new Error('Values to set must be an object');
  const columns = Object.keys(set);
  if (columns.length === 0) throw new Error('No values to set');

  let text = '';
  for (const column of columns) {
    if (text !== '') text += ', ';
    text += `${name(c, column)} = ${dataValue(c, set[column])}`;
  }
  return text;
}

function between(c: Context, column: string, not: string, value: any): string {
  const start = `( ${name(c, column)} ${not}BETWEEN `;
  const range = Array.isArray(value) === true && value.length === 1 ? value[0] : value;
  if (range instanceof Statement) return `${start}${embed(c, range)} )`;
  if (kindOf(value) !== ARRAY || value.length !== 2) {
    throw new Error(`Operator "${not}BETWEEN" requires an array with two values or an SQL statement`);
  }
  return `${start}${operand(c, value[0])} AND ${operand(c, value[1])} )`;
}

function bind(c: Context, value: any): string {
  if (c.values.push(value) > MAX_VALUES) throw new Error(`More than ${MAX_VALUES} values are not supported`);
  return PLACEHOLDER;
}

function checkOptions(options: any, known: string[]): Record<string, any> {
  if (options == null) return NONE;
  if (kindOf(options) !== OBJECT) throw new Error('Options must be an object');
  for (const option of Object.keys(options)) {
    if (known.includes(option) === false) throw new Error(`Unknown option ${show(option)}`);
  }
  return options;
}

// Where each of the parentheses that open the text, with nothing but whitespace between them, is closed. All in one
// pass, so that many of them are no more work than one.
function closing(text: string, first: number): number[] {
  let leading = 0;
  for (let i = first; text[i] === '(' || isSpace(text.charCodeAt(i)) === true; i++) if (text[i] === '(') leading++;

  const closes: number[] = [];
  let depth = 0;
  for (let i = first; i < text.length; i++) {
    const char = text[i];
    if (char === '\\') i++;
    else if (char === '(') depth++;
    else if (char === ')') {
      depth--;
      if (depth < leading) closes[depth] ??= i;
      if (depth === 0) break;
    }
  }
  return closes;
}

// column: value, with the operator from the options. If that is one that excludes, all values of an array have to
// match, as they do for an operator that comes with the values.
function columnCondition(c: Context, column: string, value: any): string {
  const config = c.config;
  enter(c);

  let text;
  switch (kindOf(value)) {
    case NULL:
      text = columnNull(c, column);
      break;
    case VALUE:
      text = `${name(c, column)} ${config.cmp} ${bind(c, value)}`;
      break;
    case OBJECT:
      text = columnOperators(c, column, value, false);
      break;
    case ARRAY:
      if (value.length === 0) text = config.excludes === true ? always(c, column) : never(c, column);
      else text = columnValues(c, column, undefined, value, config.or === true && config.excludes === false);
      break;
    default:
      text = `( ${name(c, column)} ${embed(c, value)} )`;
  }

  c.depth--;
  return text;
}

function columnNull(c: Context, column: string): string {
  return `${name(c, column)} ${c.config.excludes === true ? 'IS NOT NULL' : 'IS NULL'}`;
}

// column: {operator: value}
function columnOperator(c: Context, column: string, key: string, value: any): string {
  const op = operator(key);
  enter(c);

  let text;
  switch (op) {
    case 'in':
      text = inList(c, column, '', value);
      break;
    case 'not_in':
      text = inList(c, column, 'NOT ', value);
      break;
    case 'between':
      text = between(c, column, '', value);
      break;
    case 'not_between':
      text = between(c, column, 'NOT ', value);
      break;
    case 'and':
    case 'or': {
      const kind = kindOf(value);
      if (kind === OBJECT) text = columnOperators(c, column, value, op === 'or');
      else if (kind === ARRAY && value.length > 0) text = columnValues(c, column, undefined, value, op === 'or');
      else throw new Error(`Operator ${show(key)} for column ${show(column)} requires an object or an array`);
      break;
    }
    case 'is':
      if (isNull(value, kindOf(value)) === false) {
        throw new Error(`Operator ${show(key)} can only take null as argument`);
      }
      text = `${name(c, column)} IS NULL`;
      break;
    case 'is_not':
    case 'not':
      if (isNull(value, kindOf(value)) === false) {
        throw new Error(`Operator ${show(key)} can only take null as argument`);
      }
      text = `${name(c, column)} IS NOT NULL`;
      break;
    case 'ident':
      text = `${name(c, column)} ${c.config.cmp} ${name(c, value)}`;
      break;
    case 'value':
      if (value === null) text = columnNull(c, column);
      else text = `${name(c, column)} ${c.config.cmp} ${bind(c, defined(value))}`;
      break;
    default:
      text = comparison(c, column, key, op, value);
  }

  c.depth--;
  return text;
}

// column: {operator: value, ...}
function columnOperators(c: Context, column: string, operators: Record<string, any>, useOr: boolean): string {
  const keys = Object.keys(operators);
  if (keys.length === 0) throw new Error(`Column ${show(column)} has an empty object for a condition`);

  let text = '';
  for (const key of keys) {
    const sql = columnOperator(c, column, key, operators[key]);
    text += text === '' ? sql : logic(useOr) + sql;
  }
  return keys.length > 1 ? `( ${text} )` : text;
}

// One condition per value, with the operator if there is one
function columnValues(c: Context, column: string, key: string | undefined, values: any[], useOr: boolean): string {
  let text = '';
  for (const value of values) {
    const sql = key === undefined ? columnCondition(c, column, value) : columnOperator(c, column, key, value);
    text += text === '' ? sql : logic(useOr) + sql;
  }
  return values.length > 1 ? `( ${text} )` : text;
}

// An operator that is nothing special
function comparison(c: Context, column: string, key: string, op: string, value: any): string {
  let kind = kindOf(value);
  if (isNull(value, kind) === true) kind = NULL;

  // One of the values has to match, or all of them for an operator that excludes. Without values that is never true
  // for the first and always true for the second, for the operators that also know what to do with null.
  if (kind === ARRAY) {
    if (value.length > 0) return columnValues(c, column, key, value, excludes(op) === false);
    const is = nullOperator(c, op);
    if (is === undefined) throw new Error(`Operator ${show(key)} does not support an empty array`);
    return is === 'IS NULL' ? never(c, column) : always(c, column);
  }

  if (kind === NULL) {
    const is = nullOperator(c, op);
    if (is === undefined) throw new Error(`Operator ${show(key)} does not support null`);
    return `${name(c, column)} ${is}`;
  }

  return `${name(c, column)} ${keyword(op)} ${operand(c, value)}`;
}

// $operator: value
function conditionOperator(c: Context, key: string, value: any): string | undefined {
  const op = operator(key);
  enter(c);

  let sql;
  switch (op) {
    case 'and':
    case 'or': {
      const kind = kindOf(value);
      if (kind === OBJECT) sql = objectConditions(c, value, op === 'or', true);
      else if (kind === ARRAY) sql = arrayConditions(c, value, op === 'or');
      else throw new Error(`Operator ${show(key)} requires an object or an array`);
      break;
    }
    case 'not':
      sql = `(NOT ${operand(c, value)})`;
      break;
    case 'ident':
      sql = name(c, value);
      break;
    case 'value':
      sql = bind(c, defined(value));
      break;
    default:
      throw new Error(`Unknown operator ${show(key)}`);
  }

  c.depth--;
  return sql;
}

// Nothing (undefined), an empty part that still counts for parentheses (empty string), or SQL. An SQL statement gets
// parentheses, because it is combined with other conditions here and has to keep its meaning.
function conditions(c: Context, value: any): string | undefined {
  enter(c);

  let sql;
  switch (kindOf(value)) {
    case NULL:
      break;
    case OBJECT:
      sql = objectConditions(c, value, false, false);
      break;
    case ARRAY:
      sql = arrayConditions(c, value, c.config.or);
      break;
    case SQL:
      sql = `( ${embed(c, value)} )`;
      break;
    default:
      throw new Error('Conditions must be objects, arrays or SQL statements');
  }

  c.depth--;
  return sql;
}

// All conditions of a statement, where an SQL statement stands alone and needs no parentheses
function conditionsClause(c: Context, keyword: string, value: any): string {
  if (value == null) return '';
  const sql = value instanceof Statement ? embed(c, value) : conditions(c, value);
  return sql ? ` ${keyword} ${sql}` : '';
}

function configure(options: any): Config {
  const o = checkOptions(options, GENERATOR_OPTIONS);

  if (o.cmp != null && typeof o.cmp !== 'string') throw new Error('Option "cmp" must be an operator');
  const cmp = o.cmp == null ? '=' : operator(o.cmp);
  if (SPECIAL.includes(cmp)) throw new Error('Option "cmp" must be an operator that compares a column with a value');

  const dialect = o.dialect ?? 'pg';
  if (dialect !== 'pg' && dialect !== 'sqlite') throw new Error('Option "dialect" must be "pg" or "sqlite"');

  const logic = o.logic ?? 'or';
  if (logic !== 'and' && logic !== 'or') throw new Error('Option "logic" must be "and" or "or"');

  // Only what databases quote names with, so there is no way to turn quoting off by accident
  const quote = o.quoteChar ?? '"';
  const brackets = Array.isArray(quote) && quote.length === 2 && quote[0] === '[' && quote[1] === ']';
  if (quote !== '"' && quote !== '`' && brackets === false) {
    throw new Error('Option "quoteChar" must be a double quote, a backtick or an array with square brackets');
  }
  const close = brackets === true ? ']' : quote;
  const escape = o.escapeChar ?? close;
  if (escape !== close && escape !== '\\') {
    throw new Error('Option "escapeChar" must be the quote character or a backslash');
  }

  const sep = o.nameSep ?? '.';
  if (sep !== '.' && sep !== '') throw new Error('Option "nameSep" must be a dot or an empty string');

  for (const option of ['sqlFalse', 'sqlTrue']) {
    if (o[option] != null && o[option] instanceof Statement === false) {
      throw new Error(`Option "${option}" must be an SQL statement`);
    }
  }

  return {
    close,
    cmp: keyword(cmp),
    escape,
    excludes: excludes(cmp),
    open: brackets === true ? '[' : quote,
    or: logic === 'or',
    sep,
    sqlFalse: o.sqlFalse ?? undefined,
    sqlTrue: o.sqlTrue ?? undefined,
    sqlite: dialect === 'sqlite'
  };
}

function conflictClause(c: Context, value: any): string {
  if (value == null) return '';
  if (value === 'nothing') return ' ON CONFLICT DO NOTHING';
  if (value instanceof Statement) return ` ON CONFLICT ${embed(c, value)}`;
  if (Array.isArray(value) === false || value.length !== 2) {
    throw new Error('onConflict must be "nothing", an SQL statement or in the form [target, set]');
  }
  return ` ON CONFLICT (${nameList(c, value[0], 'onConflict target')}) DO UPDATE SET ${assignments(c, value[1])}`;
}

// Values of INSERT and UPDATE are data, whatever they look like, and only an SQL statement is SQL
function dataValue(c: Context, value: any): string {
  return kindOf(value) === SQL ? embed(c, value) : bind(c, value);
}

function defined(value: any): any {
  if (value === undefined) throw new Error('Undefined is not supported as a condition or value, use null for NULL');
  return value;
}

// An SQL statement as part of this one, with its values
function embed(c: Context, statement: Statement): string {
  const parts = statement.parts;
  const values = statement.values;

  let text = parts[0];
  for (let i = 1; i < parts.length; i++) text += bind(c, values[i - 1]) + parts[i];
  if (!text) throw new Error('SQL statements must not be empty');
  return text;
}

function enter(c: Context): void {
  if (++c.depth > MAX_DEPTH) throw new Error('Data structure is nested too deeply');
  work(c, 1);
}

// Operators that say what a value must not be
function excludes(op: string): boolean {
  return op === '<>' || op === 'is_distinct_from' || op.startsWith('!') || op.startsWith('not_') || NOT_LIKE.test(op);
}

// A NUL that was not written for a value would shift all values that follow it
function finish(c: Context, text: string): Statement {
  const parts = text.split(PLACEHOLDER);
  if (parts.length !== c.values.length + 1) throw new Error('SQL statements must not contain NUL characters');
  return new Statement(parts, c.values);
}

function forClause(c: Context, value: any): string {
  if (value === 'update') return ' FOR UPDATE';
  if (value instanceof Statement) return ` FOR ${embed(c, value)}`;
  throw new Error('for must be "update" or an SQL statement');
}

// Names or SQL to group by
function groupBy(c: Context, value: any): string {
  if (value instanceof Statement) return embed(c, value);
  if (Array.isArray(value) === false) throw new Error('groupBy must be a non-empty array or an SQL statement');
  return nameList(c, value, 'groupBy');
}

// column IN ( value, ... )
function inList(c: Context, column: string, not: string, value: any): string {
  const kind = kindOf(value);
  if (kind === NULL) throw new Error(`Operator "${not}IN" does not support null`);
  if (kind === SQL) return `${name(c, column)} ${not}IN ( ${unwrap(embed(c, value))} )`;
  if (kind !== ARRAY) return `${name(c, column)} ${not}IN ( ${operand(c, value)} )`;
  if (value.length === 0) return not === '' ? never(c, column) : always(c, column);

  let text = '';
  for (const element of value) {
    if (element === null) throw new Error(`Null is not supported in lists for the "${not}IN" operator`);
    text += text === '' ? operand(c, element) : `, ${operand(c, element)}`;
  }
  return `${name(c, column)} ${not}IN ( ${text} )`;
}

function insertData(c: Context, data: any): string {
  const kind = kindOf(data);
  if (kind === SQL) return ` ${embed(c, data)}`;
  if (kind === ARRAY) return insertRows(c, data);
  if (kind !== OBJECT) throw new Error('Values to insert must be an object, an array of objects or an SQL statement');

  const columns = Object.keys(data);
  if (columns.length === 0) throw new Error('No values to insert');

  let names = '';
  let values = '';
  for (const column of columns) {
    if (names !== '') {
      names += ', ';
      values += ', ';
    }
    names += name(c, column);
    values += dataValue(c, data[column]);
  }
  return ` (${names}) VALUES (${values})`;
}

// Rows with the columns of all of them, and DEFAULT where one is missing
function insertRows(c: Context, rows: any[]): string {
  const columns = new Set<string>();
  for (const row of rows) {
    if (kindOf(row) !== OBJECT) throw new Error('Rows to insert must all be objects');
    for (const column of Object.keys(row)) {
      work(c, column.length + 1);
      columns.add(column);
    }
  }
  if (columns.size === 0) throw new Error('No values to insert');

  let names = '';
  for (const column of columns) names += names === '' ? name(c, column) : `, ${name(c, column)}`;

  let values = '';
  for (const row of rows) {
    let text = '';
    for (const column of columns) {
      work(c, column.length + 1);
      if (text !== '') text += ', ';
      text += Object.hasOwn(row, column) ? dataValue(c, row[column]) : 'DEFAULT';
    }
    values += values === '' ? `(${text})` : `, (${text})`;
  }

  return ` (${names}) VALUES ${values}`;
}

// A value that is null is compared like null
function isNull(value: any, kind: number): boolean {
  return kind === NULL || (kind === OBJECT && value.$value === null && Object.keys(value).length === 1);
}

function isSpace(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13);
}

// [table, column, column of the first table, ...], with the type of the join in front if there is one
function join(c: Context, first: string | undefined, parts: any[]): string {
  const length = parts.length;
  if (length < 3) throw new Error('Joins must be in the form [table, column, column]');

  let text = ' JOIN ';
  let offset = 0;
  if (length % 2 === 0) {
    const type = parts[0];
    if (typeof type !== 'string' || /^[a-z ]+$/i.test(type) === false) {
      throw new Error('Join types must be words like "left"');
    }
    text = ` ${type.toUpperCase()} JOIN `;
    offset = 1;
  }

  const table = parts[offset];
  text += `${name(c, table)} ON (`;
  for (let i = offset + 1; i + 1 < length; i += 2) {
    if (i > offset + 1) text += ' AND ';
    text += `${joinColumn(c, table, parts[i])} = ${joinColumn(c, first, parts[i + 1])}`;
  }
  return `${text})`;
}

// A column gets the name of its table, unless it comes with one, which it never does if names are not taken apart
function joinColumn(c: Context, table: string | undefined, column: any): string {
  if (c.config.sep !== '' && typeof column === 'string' && column.indexOf('.') > 0) return name(c, column);
  if (table === undefined) throw new Error('Joins need a table to join with');
  return `${name(c, table)}.${name(c, column)}`;
}

function keyword(op: string): string {
  return op.toUpperCase().replaceAll('_', ' ');
}

// NULL is no value, and functions are not data
function kindOf(value: any): number {
  if (value === null) return NULL;

  const type = typeof value;
  if (type !== 'object') {
    if (type === 'function' || type === 'symbol') throw new Error(`A ${type} is not supported as a condition or value`);
    defined(value);
    return VALUE;
  }

  if (Array.isArray(value)) return ARRAY;
  if (value instanceof Statement) return SQL;

  // Only plain objects are taken apart, everything else is for the database driver
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? OBJECT : VALUE;
}

function logic(useOr: boolean): string {
  return useOr === true ? ' OR ' : ' AND ';
}

// Names are quoted part by part, and "*" stays what it is
function name(c: Context, value: any): string {
  if (typeof value !== 'string') throw new Error('Names must be strings');
  if (value === '') throw new Error('Names must not be empty');
  if (value.includes(PLACEHOLDER)) throw new Error('Names must not contain NUL characters');

  const config = c.config;
  const sep = config.sep;
  if (sep === '' || value.includes(sep) === false) return value === '*' ? value : quote(config, value);

  let text = '';
  for (const part of value.split(sep)) {
    if (part === '') throw new Error(`Name ${show(value)} has an empty part`);
    if (text !== '') text += sep;
    text += part === '*' ? part : quote(config, part);
  }
  return text;
}

// A name, an SQL statement, or a list of them
function nameList(c: Context, value: any, what: string): string {
  if (Array.isArray(value) === false) return nameOrSQL(c, value);
  if (value.length === 0) throw new Error(`${what} must not be empty`);

  let text = '';
  for (const element of value) text += text === '' ? nameOrSQL(c, element) : `, ${nameOrSQL(c, element)}`;
  return text;
}

function nameOrSQL(c: Context, value: any): string {
  return value instanceof Statement ? embed(c, value) : name(c, value);
}

// A condition that is never true, for a column that still has to be a valid name, see "always"
function never(c: Context, column: string): string {
  work(c, column.length);
  name(c, column);
  return c.config.sqlFalse === undefined ? '0=1' : embed(c, c.config.sqlFalse);
}

// What comparing with NULL means for an operator, if it means anything
function nullOperator(c: Context, op: string): string | undefined {
  // The operator from the options is the one that says if something is the same
  if (keyword(op) === c.config.cmp) return c.config.excludes === true ? 'IS NOT NULL' : 'IS NULL';
  if (op === '=' || LIKE.test(op) === true) return 'IS NULL';
  if (op === '!=' || op === '<>' || NOT_LIKE.test(op) === true) return 'IS NOT NULL';
  return undefined;
}

function number(c: Context, value: any, what: string): string {
  if (kindOf(value) !== VALUE) throw new Error(`${what} must be a number`);
  return bind(c, value);
}

// {column: value, $operator: value, ...}
function objectConditions(c: Context, object: Record<string, any>, useOr: boolean, counts: boolean) {
  const keys = Object.keys(object);
  if (keys.length === 0) return undefined;
  if (keys.length === 1) {
    const sql = pair(c, keys[0], object[keys[0]]);
    return counts === true && sql === undefined ? '' : sql;
  }

  // Parentheses depend on the number of keys, not on how many of them turn into SQL
  let text = '';
  for (const key of keys) {
    const sql = pair(c, key, object[key]);
    if (sql) text += text === '' ? sql : logic(useOr) + sql;
  }
  return text === '' ? text : `( ${text} )`;
}

// Something that has to turn into SQL, because there is no way to leave it out
function operand(c: Context, value: any): string {
  if (kindOf(value) === VALUE) return bind(c, value);
  const sql = conditions(c, value);
  if (!sql) throw new Error('Null and empty conditions are not supported here');
  return sql;
}

// Lower case words with underscores between them: "notIn", "NOT IN" and "$not_in" are all "not_in"
function operator(key: string): string {
  const op = key.length > 1 && key.startsWith('$') ? key.slice(1) : key;
  if (op.length > MAX_OPERATOR) throw new Error(`Operator ${show(key)} is too long`);
  if (WORDS.test(op)) return op;

  // Symbols that start a comment are not an operator
  if (SYMBOLS.test(op) && op.includes('--') === false && op.includes('/*') === false) return op;

  const words = op
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/ +/g, '_')
    .toLowerCase();
  if (WORDS.test(words) === false) throw new Error(`Operator ${show(key)} contains unsupported characters`);
  return words;
}

function orderBy(c: Context, value: any, direction: string, arrays: number): string {
  work(c, 1);

  let text = '';
  const kind = kindOf(value);
  if (kind === ARRAY) {
    if (arrays === 2) throw new Error('Arrays in orderBy are nested too deeply');
    for (const element of value) {
      const sql = orderBy(c, element, direction, arrays + 1);
      if (sql !== '') text += text === '' ? sql : `, ${sql}`;
    }
  } else if (kind === OBJECT) {
    const keys = Object.keys(value);
    const key = keys[0];
    if (direction !== '' || keys.length !== 1 || (key !== 'asc' && key !== 'desc')) {
      throw new Error('Objects in orderBy must have exactly one key, "asc" or "desc", and cannot be nested');
    }
    text = orderBy(c, value[key], key === 'asc' ? ' ASC' : ' DESC', 0);
  } else if (kind === SQL) {
    text = embed(c, value) + direction;
  } else {
    text = name(c, value) + direction;
  }

  return text;
}

// key: value
function pair(c: Context, key: string, value: any): string | undefined {
  if (key.length > 1 && key.startsWith('$')) return conditionOperator(c, key, value);

  // A key that is only punctuation is "*", or an operator that lost its column
  if (key !== '' && COLUMN.test(key) === false) throw new Error(`${show(key)} is not supported as a column name`);
  return columnCondition(c, key, value);
}

// The character that ends a name is escaped, and so is the one it is escaped with if that is another
function quote(config: Config, part: string): string {
  const close = config.close;
  const escape = config.escape;

  let text = part;
  if (escape !== close && text.includes(escape)) text = text.replaceAll(escape, escape + escape);
  if (text.includes(close)) text = text.replaceAll(close, escape + close);
  return config.open + text + close;
}

function returningClause(c: Context, value: any): string {
  return value == null ? '' : ` RETURNING ${nameList(c, value, 'returning')}`;
}

// Names, [name, alias] pairs and SQL statements
function selectFields(c: Context, fields: any): string {
  if (fields == null) return '*';
  if (Array.isArray(fields) === false) return nameOrSQL(c, fields);
  if (fields.length === 0) throw new Error('Fields must not be empty');

  let text = '';
  for (const field of fields) {
    if (text !== '') text += ', ';
    if (Array.isArray(field) === false) text += nameOrSQL(c, field);
    else if (field.length !== 2) throw new Error('Field aliases must be in the form [name, alias]');
    else text += `${nameOrSQL(c, field[0])} AS ${nameOrSQL(c, field[1])}`;
  }
  return text;
}

// A table, or a list of tables and joins with the first of them
function selectTables(c: Context, tables: any): string {
  if (Array.isArray(tables) === false) return nameOrSQL(c, tables);

  let text = '';
  let others = '';
  let first;
  for (const table of tables) {
    if (Array.isArray(table)) continue;
    if (text !== '') others += `, ${nameOrSQL(c, table)}`;
    else if (typeof table === 'string') first = table;
    if (text === '') text = nameOrSQL(c, table);
  }
  if (text === '') throw new Error('At least one table is required');

  // JOIN binds more tightly than a comma and would not see the first table behind the others. Joins have no values,
  // so writing them first leaves the values of the other tables in the right order.
  for (const table of tables) {
    if (Array.isArray(table)) text += join(c, first, table);
  }
  return text + others;
}

// For error messages: the start of a name, on one line
function show(value: string): string {
  return JSON.stringify(value.slice(0, 60));
}

// SQL for a list can have parentheses of its own, which are removed: pair by pair, for as long as the first one of
// what is left is closed by the last one. A backslash hides the character that follows it.
function unwrap(text: string): string {
  let start = 0;
  let end = text.length;
  let closes: number[] | undefined;

  for (let level = 0; ; level++) {
    let i = start;
    let j = end;
    while (i < j && isSpace(text.charCodeAt(i)) === true) i++;
    while (j > i && isSpace(text.charCodeAt(j - 1)) === true) j--;
    if (j - i < 2 || text[i] !== '(' || text[j - 1] !== ')') break;

    // Without another closing parenthesis in between there is nothing the first one could be closed by
    if (text.lastIndexOf(')', j - 2) > i && (closes ??= closing(text, i))[level] !== j - 1) break;
    start = i + 1;
    end = j - 1;
  }

  if (start === end) throw new Error('SQL statements must not be empty');
  return text.slice(start, end);
}

// Nothing limits data that turns into no SQL and no values, other than counting what is done with it
function work(c: Context, steps: number): void {
  if ((c.steps += steps) > MAX_STEPS) throw new Error('Data structure is too large');
}
