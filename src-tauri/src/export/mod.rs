use rust_xlsxwriter::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sqlx::postgres::PgArguments;
use sqlx::{Arguments, PgPool};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;

use crate::data::quote_ident;
use crate::error::AppError;
use crate::metadata::postgres as pg_meta;
use crate::query::QueryColumn;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    Csv,
    Tsv,
    Json,
    SqlInsert,
    Xlsx,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    pub format: ExportFormat,
    pub include_header: bool,
    pub null_representation: String,
    pub table_name: Option<String>,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub rows_exported: usize,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub headers: Vec<String>,
    pub sample_rows: Vec<Vec<String>>,
    pub total_rows: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub rows_imported: usize,
    pub message: String,
}

fn value_to_string(val: &Value, null_repr: &str) -> String {
    match val {
        Value::Null => null_repr.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.clone(),
        Value::Array(_) | Value::Object(_) => val.to_string(),
    }
}

fn value_to_sql_literal(val: &Value) -> String {
    match val {
        Value::Null => "NULL".to_string(),
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => format!("'{}'", s.replace('\'', "''")),
        Value::Array(_) | Value::Object(_) => {
            format!("'{}'", val.to_string().replace('\'', "''"))
        }
    }
}

pub fn export_rows(
    columns: &[QueryColumn],
    rows: &[Vec<Value>],
    options: &ExportOptions,
) -> Result<ExportResult, AppError> {
    let path = Path::new(&options.file_path);
    if options.file_path.trim().is_empty() {
        return Err(AppError::Validation(
            "Export file path is required".to_string(),
        ));
    }
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    match options.format {
        ExportFormat::Csv | ExportFormat::Tsv => {
            let delimiter = if options.format == ExportFormat::Tsv {
                b'\t'
            } else {
                b','
            };
            let mut wtr = csv::WriterBuilder::new()
                .delimiter(delimiter)
                .from_path(path)
                .map_err(|e| AppError::Storage(format!("Failed to open export file: {e}")))?;

            if options.include_header {
                let headers: Vec<&str> = columns.iter().map(|c| c.name.as_str()).collect();
                wtr.write_record(&headers)
                    .map_err(|e| AppError::Storage(format!("CSV header write failed: {e}")))?;
            }
            for row in rows {
                let record: Vec<String> = row
                    .iter()
                    .map(|v| value_to_string(v, &options.null_representation))
                    .collect();
                wtr.write_record(&record)
                    .map_err(|e| AppError::Storage(format!("CSV row write failed: {e}")))?;
            }
            wtr.flush()
                .map_err(|e| AppError::Storage(format!("CSV flush failed: {e}")))?;
        }
        ExportFormat::Json => {
            let objects: Vec<Value> = rows
                .iter()
                .map(|row| {
                    let mut map = Map::new();
                    for (idx, col) in columns.iter().enumerate() {
                        let val = row.get(idx).cloned().unwrap_or(Value::Null);
                        map.insert(col.name.clone(), val);
                    }
                    Value::Object(map)
                })
                .collect();
            let file = File::create(path)?;
            let writer = BufWriter::new(file);
            serde_json::to_writer_pretty(writer, &objects)?;
        }
        ExportFormat::SqlInsert => {
            let target = options
                .table_name
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("exported_table");
            let col_list = columns
                .iter()
                .map(|c| quote_ident(&c.name))
                .collect::<Vec<_>>()
                .join(", ");
            let file = File::create(path)?;
            let mut writer = BufWriter::new(file);
            for row in rows {
                let vals = row
                    .iter()
                    .map(value_to_sql_literal)
                    .collect::<Vec<_>>()
                    .join(", ");
                writeln!(
                    writer,
                    "INSERT INTO {} ({col_list}) VALUES ({vals});",
                    quote_ident(target)
                )?;
            }
            writer.flush()?;
        }
        ExportFormat::Xlsx => {
            let mut workbook = Workbook::new();
            let sheet = workbook.add_worksheet();
            let mut row_offset = 0u32;

            if options.include_header {
                for (c_idx, col) in columns.iter().enumerate() {
                    sheet
                        .write_string(0, c_idx as u16, &col.name)
                        .map_err(|e| AppError::Storage(format!("XLSX header error: {e}")))?;
                }
                row_offset = 1;
            }

            for (r_idx, row) in rows.iter().enumerate() {
                let excel_row = r_idx as u32 + row_offset;
                for (c_idx, val) in row.iter().enumerate() {
                    let s = value_to_string(val, &options.null_representation);
                    sheet
                        .write_string(excel_row, c_idx as u16, &s)
                        .map_err(|e| AppError::Storage(format!("XLSX write error: {e}")))?;
                }
            }

            workbook
                .save(path)
                .map_err(|e| AppError::Storage(format!("Failed to save XLSX: {e}")))?;
        }
    }

    Ok(ExportResult {
        rows_exported: rows.len(),
        file_path: options.file_path.clone(),
    })
}

pub fn preview_import_csv(file_path: &str, delimiter: u8) -> Result<ImportPreview, AppError> {
    let mut rdr = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .from_path(file_path)
        .map_err(|e| AppError::Validation(format!("Failed to read CSV file: {e}")))?;

    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| AppError::Validation(format!("Failed to parse headers: {e}")))?
        .iter()
        .map(|s| s.to_string())
        .collect();

    let mut sample_rows = Vec::new();
    let mut total_rows = 0usize;

    for record in rdr.records() {
        let rec = record.map_err(|e| AppError::Validation(format!("CSV parse error: {e}")))?;
        total_rows += 1;
        if sample_rows.len() < 20 {
            sample_rows.push(rec.iter().map(|s| s.to_string()).collect());
        }
    }

    Ok(ImportPreview {
        headers,
        sample_rows,
        total_rows,
    })
}

pub async fn import_csv_into_table(
    pool: &PgPool,
    schema: &str,
    table: &str,
    file_path: &str,
    delimiter: u8,
    column_mapping: &HashMap<String, String>,
    read_only: bool,
) -> Result<ImportResult, AppError> {
    if read_only {
        return Err(AppError::Validation(
            "Session is read-only. Import is disabled.".to_string(),
        ));
    }
    if column_mapping.is_empty() {
        return Err(AppError::Validation(
            "At least one column mapping is required".to_string(),
        ));
    }

    let details = pg_meta::fetch_table_details(pool, schema, table).await?;
    for target_col in column_mapping.values() {
        if !details.columns.iter().any(|c| &c.name == target_col) {
            return Err(AppError::Validation(format!(
                "Target column {target_col} does not exist in {schema}.{table}"
            )));
        }
    }

    let mut rdr = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .from_path(file_path)
        .map_err(|e| AppError::Validation(format!("Failed to open CSV file: {e}")))?;

    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| AppError::Validation(format!("Failed to parse headers: {e}")))?
        .iter()
        .map(|s| s.to_string())
        .collect();

    let mapped_indices: Vec<(usize, String)> = headers
        .iter()
        .enumerate()
        .filter_map(|(idx, h)| column_mapping.get(h).map(|target| (idx, target.clone())))
        .collect();

    if mapped_indices.is_empty() {
        return Err(AppError::Validation(
            "No CSV headers matched the column mapping".to_string(),
        ));
    }

    let qualified_table = format!("{}.{}", quote_ident(schema), quote_ident(table));
    let col_list = mapped_indices
        .iter()
        .map(|(_, target)| quote_ident(target))
        .collect::<Vec<_>>()
        .join(", ");
    let placeholders = (1..=mapped_indices.len())
        .map(|i| format!("${i}"))
        .collect::<Vec<_>>()
        .join(", ");
    let insert_sql = format!("INSERT INTO {qualified_table} ({col_list}) VALUES ({placeholders})");

    let mut tx = pool
        .begin()
        .await
        .map_err(|e| AppError::Storage(format!("Failed to start import transaction: {e}")))?;

    let mut rows_imported = 0usize;
    for record in rdr.records() {
        let rec = record.map_err(|e| AppError::Validation(format!("CSV row error: {e}")))?;
        let mut args = PgArguments::default();
        for (src_idx, _) in &mapped_indices {
            let cell = rec.get(*src_idx).unwrap_or("");
            if cell.is_empty() {
                let _ = args.add(None::<String>);
            } else {
                let _ = args.add(cell);
            }
        }
        sqlx::query_with(&insert_sql, args)
            .execute(&mut *tx)
            .await
            .map_err(|e| {
                AppError::Validation(format!("Import failed at row {}: {e}", rows_imported + 1))
            })?;
        rows_imported += 1;
    }

    tx.commit()
        .await
        .map_err(|e| AppError::Storage(format!("Failed to commit import: {e}")))?;

    Ok(ImportResult {
        rows_imported,
        message: format!("Imported {rows_imported} row(s) into {schema}.{table}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use uuid::Uuid;

    #[test]
    fn exports_csv_json_sql_and_xlsx() {
        let dir = std::env::temp_dir().join(format!("univ-db-export-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let cols = vec![
            QueryColumn {
                name: "id".to_string(),
                type_name: "int4".to_string(),
            },
            QueryColumn {
                name: "name".to_string(),
                type_name: "text".to_string(),
            },
        ];
        let rows = vec![vec![json!(1), json!("Alice")], vec![json!(2), Value::Null]];

        let csv_path = dir.join("out.csv");
        export_rows(
            &cols,
            &rows,
            &ExportOptions {
                format: ExportFormat::Csv,
                include_header: true,
                null_representation: "NULL".to_string(),
                table_name: None,
                file_path: csv_path.to_string_lossy().to_string(),
            },
        )
        .unwrap();
        let csv_text = std::fs::read_to_string(&csv_path).unwrap();
        assert!(csv_text.contains("id,name\n1,Alice\n2,NULL"));

        let preview = preview_import_csv(csv_path.to_str().unwrap(), b',').unwrap();
        assert_eq!(preview.headers, vec!["id", "name"]);
        assert_eq!(preview.total_rows, 2);

        let sql_path = dir.join("out.sql");
        export_rows(
            &cols,
            &rows,
            &ExportOptions {
                format: ExportFormat::SqlInsert,
                include_header: false,
                null_representation: "NULL".to_string(),
                table_name: Some("users".to_string()),
                file_path: sql_path.to_string_lossy().to_string(),
            },
        )
        .unwrap();
        let sql_text = std::fs::read_to_string(&sql_path).unwrap();
        assert!(sql_text.contains("INSERT INTO \"users\" (\"id\", \"name\") VALUES (1, 'Alice');"));

        let xlsx_path = dir.join("out.xlsx");
        export_rows(
            &cols,
            &rows,
            &ExportOptions {
                format: ExportFormat::Xlsx,
                include_header: true,
                null_representation: "".to_string(),
                table_name: None,
                file_path: xlsx_path.to_string_lossy().to_string(),
            },
        )
        .unwrap();
        assert!(xlsx_path.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
