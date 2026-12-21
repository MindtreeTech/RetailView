import sql from 'mssql';

export interface SqlParam {
  name: string;
  value: unknown;
  type: sql.ISqlType | (() => sql.ISqlType) | sql.ISqlTypeFactoryWithNoParams;
}

/**
 * Builds parameter placeholders so that every value reaches SQL Server as a typed parameter.
 * Never concatenate user input into SQL text: use add()/int()/str()/date()/list().
 */
export class SqlParams {
  private readonly params: SqlParam[] = [];

  constructor(private readonly prefix = 'p') {}

  private next(value: unknown, type: SqlParam['type']): string {
    const name = `${this.prefix}${this.params.length}`;
    this.params.push({ name, value, type });
    return `@${name}`;
  }

  int(value: number): string {
    return this.next(value, sql.Int);
  }

  bigint(value: number | string): string {
    return this.next(value, sql.BigInt);
  }

  str(value: string, length = 200): string {
    return this.next(value, sql.NVarChar(length));
  }

  /** ISO date string (YYYY-MM-DD) cast to DATE on the server. */
  date(isoDate: string): string {
    return `CAST(${this.next(isoDate, sql.VarChar(10))} AS DATE)`;
  }

  /** Comma-separated placeholders for an IN list. Empty lists produce a never-matching NULL. */
  strList(values: string[], length = 50): string {
    if (values.length === 0) return 'NULL';
    return values.map((v) => this.str(v, length)).join(', ');
  }

  intList(values: number[]): string {
    if (values.length === 0) return 'NULL';
    return values.map((v) => this.int(v)).join(', ');
  }

  all(): readonly SqlParam[] {
    return this.params;
  }
}
