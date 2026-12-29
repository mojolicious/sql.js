import {insert, remove, select, update} from './generator.ts';
import {Statement} from './statement.ts';

export {Statement};
export * from './util.ts';

export function sql(parts: TemplateStringsArray, ...values: any[]): Statement {
  return Statement.sql(parts, ...values);
}

// Statements generated from data structures
sql.delete = remove;
sql.insert = insert;
sql.select = select;
sql.update = update;

export function sqlUnsafe(parts: TemplateStringsArray, ...values: any[]): Statement {
  return Statement.sqlUnsafe(parts, ...values);
}
