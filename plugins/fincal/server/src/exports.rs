//! CSV and XLSX transaction exports with spreadsheet-formula hardening.
use crate::Cx;
use fincal_api::*;
use fincal_core::reports;
use rust_xlsxwriter::Workbook;
use twodb_sdk::prelude::*;

/// Only text columns are escaped. Numeric amount columns remain numeric in XLSX.
pub fn safe_text(text: &str) -> String {
    let trimmed = text.trim_start();
    if trimmed.starts_with(['=', '+', '-', '@']) { format!("'{text}") } else { text.into() }
}
const HEADERS: [&str; 10] = ["Day", "Kind", "Paise", "Payee", "Tags", "Note", "Method", "Reference", "Fields", "Files"];
fn text_cells(info: &TransactionInfo) -> [String; 10] {
    let t = &info.transaction;
    [
        safe_text(&t.day),
        safe_text(&t.kind),
        t.amount.to_string(),
        safe_text(&info.payee),
        safe_text(&info.tags.join(", ")),
        safe_text(&t.note),
        safe_text(&t.method),
        safe_text(t.reference.as_deref().unwrap_or("")),
        safe_text(&info.fields.iter().map(|f| format!("{}: {}", f.name, f.value)).collect::<Vec<_>>().join("\n")),
        safe_text(&info.files.iter().map(|f| f.name.clone()).collect::<Vec<_>>().join("\n")),
    ]
}
pub fn csv_bytes(data: Vec<TransactionInfo>) -> Result<Vec<u8>> {
    let mut output = vec![];
    {
        let mut writer = csv::Writer::from_writer(&mut output);
        writer.write_record(HEADERS).map_err(Error::internal)?;
        for info in data {
            writer.write_record(text_cells(&info)).map_err(Error::internal)?;
        }
        writer.flush().map_err(Error::internal)?;
    }
    Ok(output)
}
pub fn xlsx_bytes(data: Vec<TransactionInfo>) -> Result<Vec<u8>> {
    let mut workbook = Workbook::new();
    let sheet = workbook.add_worksheet().set_name("Transactions").map_err(Error::internal)?;
    for (column, header) in HEADERS.into_iter().enumerate() {
        sheet.write_string(0, column as u16, header).map_err(Error::internal)?;
    }
    for (row, info) in data.into_iter().enumerate() {
        let amount = info.transaction.amount;
        for (column, value) in text_cells(&info).into_iter().enumerate() {
            sheet.write_string((row + 1) as u32, column as u16, value).map_err(Error::internal)?;
        }
        sheet.write_number((row + 1) as u32, 2, amount as f64).map_err(Error::internal)?;
    }
    workbook.save_to_buffer().map_err(Error::internal)
}

pub async fn export(cx: Cx, request: Export) -> Result<String> {
    if !["csv", "xlsx"].contains(&request.format.as_str()) {
        return Err(fincal_core::invalid("Export format is csv or xlsx."));
    }
    let mut all = vec![];
    let mut after = None;
    loop {
        let filter = request.filter.clone();
        let page = cx
            .db()
            .tx(move |tx| reports::list_transactions(&crate::store::Store(tx), ListTransactions { filter, after, count: 500 }))
            .await?;
        after = page.next.clone();
        all.extend(page.transactions);
        if after.is_none() {
            break;
        }
    }
    let (format, kind, bytes) = if request.format == "csv" {
        ("csv", "text/csv", csv_bytes(all)?)
    } else {
        ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsx_bytes(all)?)
    };
    let row = ExportRow { id: Id::new(), owner_id: cx.user()?, file: FileId::new(), format: format.into(), created_at: cx.now() };
    let stored = row.clone();
    cx.db().unfiltered("record a server-generated private Fincal export").tx(move |tx| tx.insert(&stored)).await?;
    let files = cx.files().unfiltered("store and sign a server-generated export for its checked owner");
    files.save(&row, row.file, kind, bytes).await?;
    files.download_link(&row, row.file, &format!("fincal-transactions.{format}")).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn formulas_are_escaped() {
        assert_eq!(safe_text("=HYPERLINK(\"bad\")"), "'=HYPERLINK(\"bad\")");
        assert_eq!(safe_text(" +cmd"), "' +cmd");
        assert_eq!(safe_text("ordinary"), "ordinary");
    }
}
