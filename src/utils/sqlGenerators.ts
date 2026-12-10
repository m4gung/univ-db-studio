import type { TableDetails } from "@/types/studio";

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function sqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
  if (typeof val === "number") return String(val);
  if (typeof val === "object") {
    return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
  }
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function buildRowInsertSql(
  tableName: string,
  columnNames: string[],
  rowValues: unknown[],
  schema?: string,
): string {
  const target = schema
    ? `${quoteIdent(schema)}.${quoteIdent(tableName)}`
    : quoteIdent(tableName);
  const cols = columnNames.map(quoteIdent).join(", ");
  const vals = rowValues.map(sqlLiteral).join(", ");
  return `INSERT INTO ${target} (${cols}) VALUES (${vals});`;
}

export function buildTableInsertTemplate(
  schema: string,
  table: string,
  details: TableDetails,
): string {
  const cols = details.columns.map((c) => quoteIdent(c.name)).join(", ");
  const placeholders = details.columns.map((c) => `:${c.name}`).join(", ");
  return `INSERT INTO ${quoteIdent(schema)}.${quoteIdent(table)} (${cols})\nVALUES (${placeholders});\n`;
}

export function buildCreateTableDdlFromDetails(details: TableDetails): string {
  const qualified = `${quoteIdent(details.schema)}.${quoteIdent(details.table)}`;
  const pkCols = details.columns
    .filter((c) => c.isPrimaryKey)
    .map((c) => quoteIdent(c.name));

  const lines = details.columns.map((c) => {
    const parts = [quoteIdent(c.name), c.dataType];
    if (!c.isNullable) parts.push("NOT NULL");
    if (c.columnDefault) parts.push(`DEFAULT ${c.columnDefault}`);
    return `  ${parts.join(" ")}`;
  });

  if (pkCols.length > 0) {
    lines.push(`  PRIMARY KEY (${pkCols.join(", ")})`);
  }

  const parts = [`CREATE TABLE ${qualified} (\n${lines.join(",\n")}\n);`];
  for (const idx of details.indexes) {
    if (!idx.isPrimary && idx.definition) {
      parts.push(`${idx.definition};`);
    }
  }
  return parts.join("\n\n");
}
