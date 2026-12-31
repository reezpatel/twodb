//! Reading and changing rows as JSON, for screens. Rows look as if the row itself was turned into JSON, so
//! the TypeScript types of the contract fit. Every name is looked up; nothing from outside becomes SQL.
use crate::{
    RowAt,
    data::{Rows, Selection, Tx, not_found},
    tables::Table,
};
use serde::Deserialize;
use serde_json::{Map, Value as Json};
use twodb_contract::{Error, Id, Merge, Result, SpaceId, Value};

/// ```json
/// { "table": "example__ticket",
///   "where": { "board_id": "01K8..", "done": false, "at": { "ge": 5, "lt": 9 }, "kind": { "in": [1, 2] } },
///   "order": ["-at", "title"], "limit": 50, "skip": 0 }
/// ```
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScreenQuery {
    pub table: String,
    /// All of them must be true. A value, or an object with `eq`, `ne`, `lt`, `le`, `gt`, `ge`, `in`.
    #[serde(default, rename = "where")]
    pub conditions: Map<String, Json>,
    /// Only rows with all these words, if the app has a search for the table.
    pub search: Option<String>,
    /// Names of columns, with `-` in front for the highest first.
    #[serde(default)]
    pub order: Vec<String>,
    pub limit: Option<u32>,
    #[serde(default)]
    pub skip: u32,
    /// Instead of the selected ones.
    pub spaces: Option<Vec<SpaceId>>,
    /// Also rows in spaces that are not selected.
    #[serde(default)]
    pub all_spaces: bool,
}

/// One change. Several together are saved all or not at all.
///
/// ```json
/// { "do": "add", "table": "example__item", "key": ["01K8.."], "values": { "quantity": -1 } }
/// ```
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case", deny_unknown_fields)]
pub enum ScreenEdit {
    /// What is left out: a new `id`, the user in the owner column, null, and 0 for `sum` columns.
    Insert {
        table: String,
        values: Map<String, Json>,
        /// Instead of the selected ones.
        spaces: Option<Vec<SpaceId>>,
    },
    Update {
        table: String,
        key: Vec<String>,
        values: Map<String, Json>,
    },
    /// For `sum` columns: how much to add.
    Add {
        table: String,
        key: Vec<String>,
        values: Map<String, Json>,
    },
    Delete {
        table: String,
        key: Vec<String>,
    },
    SetSpaces {
        table: String,
        key: Vec<String>,
        spaces: Vec<SpaceId>,
    },
}

fn object(t: &Table, row: Vec<Value>) -> Result<Json> {
    t.columns.iter().zip(row).map(|(c, v)| Ok((c.name.to_string(), c.to_json(v)?))).collect::<Result<Map<_, _>>>().map(Json::Object)
}

impl Rows<'_> {
    pub(crate) fn screen(&self, q: &ScreenQuery) -> Result<Vec<Json>> {
        let t = self.tables.get(&q.table)?;
        let (sql, values) = conditions(t, &q.conditions)?;
        let rows = self.all_values(t, self.selection(t, q, (&sql, &values))?)?;
        rows.into_iter().map(|r| object(t, r)).collect()
    }
    pub(crate) fn screen_count(&self, q: &ScreenQuery) -> Result<u64> {
        let t = self.tables.get(&q.table)?;
        let (sql, values) = conditions(t, &q.conditions)?;
        self.count_values(t, self.selection(t, q, (&sql, &values))?)
    }
    fn selection<'q>(&self, t: &Table, q: &'q ScreenQuery, condition: (&'q str, &'q [Value])) -> Result<Selection<'q>> {
        let order = |name: &String| {
            let (name, down) = name.strip_prefix('-').map_or((&**name, ""), |n| (n, " DESC"));
            Ok(format!("r.{}{down}", t.column(name)?.name))
        };
        let limit = (q.limit.is_some() || q.skip > 0).then(|| (q.limit.unwrap_or(u32::MAX), q.skip));
        Ok(Selection {
            condition: Some(condition),
            order: q.order.iter().map(order).collect::<Result<_>>()?,
            limit,
            spaces: q.spaces.as_deref(),
            all_spaces: q.all_spaces,
            search: q.search.as_deref(),
        })
    }
    pub(crate) fn screen_row(&self, at: &RowAt) -> Result<Option<Json>> {
        let t = self.tables.get(&at.table)?;
        self.get_values(t, &t.key(&at.key)?)?.map(|r| object(t, r)).transpose()
    }
}

fn conditions(t: &Table, all: &Map<String, Json>) -> Result<(String, Vec<Value>)> {
    let (mut sql, mut values) = (vec!["1".to_string()], vec![]);
    for (name, wanted) in all {
        let c = t.column(name)?;
        if !c.is_plain() {
            return Err(Error::new("column.not_comparable", format!("{name} cannot be compared.")));
        }
        let is = Map::from_iter([("eq".to_string(), wanted.clone())]);
        for (how, v) in wanted.as_object().unwrap_or(&is) {
            let with = match &**how {
                "eq" => "IS",
                "ne" => "IS NOT",
                "lt" => "<",
                "le" => "<=",
                "gt" => ">",
                "ge" => ">=",
                "in" => {
                    let list = v.as_array().filter(|l| l.len() <= 1000);
                    let list = list.ok_or_else(|| Error::new("query.invalid", "\"in\" needs a list with at most 1000 values."))?;
                    sql.push(format!("r.{} IN ({})", c.name, vec!["?"; list.len()].join(",")));
                    values.extend(list.iter().map(|v| c.from_json(v)).collect::<Result<Vec<_>>>()?);
                    continue;
                }
                _ => return Err(Error::new("query.invalid", format!("There is no comparison {how:?}."))),
            };
            sql.push(format!("r.{} {with} ?", c.name));
            // To look for rows without a value, also if the column always has one.
            values.push(if v.is_null() { Value::Null } else { c.from_json(v)? });
        }
    }
    Ok((sql.join(" AND "), values))
}

impl ScreenEdit {
    pub(crate) fn table(&self) -> &str {
        match self {
            ScreenEdit::Insert { table, .. }
            | ScreenEdit::Update { table, .. }
            | ScreenEdit::Add { table, .. }
            | ScreenEdit::Delete { table, .. }
            | ScreenEdit::SetSpaces { table, .. } => table,
        }
    }
    /// For adding a file.
    pub(crate) fn set(&mut self, column: &str, v: Json) -> Result<()> {
        match self {
            ScreenEdit::Insert { values, .. } | ScreenEdit::Update { values, .. } => Ok(drop(values.insert(column.into(), v))),
            _ => Err(Error::new("edit.invalid", "A file comes with an insert or an update.")),
        }
    }
}

impl Tx<'_> {
    /// Which row it was.
    pub fn screen_edit(&self, e: &ScreenEdit) -> Result<RowAt> {
        let t = self.tables.to_write(e.table())?;
        let at = |key: &[String]| RowAt { table: t.name.clone(), key: key.to_vec() };
        match e {
            ScreenEdit::Insert { values, spaces, .. } => {
                for name in values.keys() {
                    t.column(name)?;
                }
                let single = t.ids().count() == 1;
                let mut row = vec![];
                for c in &t.columns {
                    row.push(match values.get(c.name) {
                        Some(v) => c.from_json(v)?,
                        None if c.id && single => Value::Text(Id::<()>::new().to_string()),
                        None if t.owner == Some(c.name) => Value::Text(self.user.to_string()),
                        None if c.nullable => Value::Null,
                        None if c.merge == Merge::Sum => Value::Integer(0),
                        None => return Err(Error::new("column.missing", format!("The value for {} is missing.", c.name))),
                    });
                }
                self.insert_values(t, &row, spaces.as_deref().unwrap_or(self.spaces))?;
                let text = |v: &Value| if let Value::Text(s) = v { s.clone() } else { String::new() };
                Ok(at(&t.columns.iter().zip(&row).filter(|(c, _)| c.id).map(|(_, v)| text(v)).collect::<Vec<_>>()))
            }
            ScreenEdit::Update { key, values, .. } => {
                let id = t.key(key)?;
                if values.keys().any(|name| t.is_storage(name)) {
                    // A retired storage column is writable for compatibility with an older app, but is
                    // deliberately absent from the public row and its JSON. Change only that column.
                    for (name, v) in values {
                        let c = t.column(name)?;
                        if !t.is_storage(name) {
                            return Err(Error::new("column.retired", "Retired and public columns cannot be changed together."));
                        }
                        self.run(
                            &format!("UPDATE {} SET {name} = ? WHERE {}", t.name, t.ids_sql("")),
                            &[c.from_json(v)?].into_iter().chain(id.iter().cloned()).collect::<Vec<_>>(),
                        )?;
                    }
                    return Ok(at(key));
                }
                let old = self.get_values(t, &id)?.ok_or_else(not_found)?;
                let mut new = old.clone();
                for (name, v) in values {
                    let c = t.column(name)?;
                    if c.merge == Merge::Sum {
                        // The new value would overwrite what others have added meanwhile.
                        return Err(Error::new("column.is_a_sum", format!("For {name}, say how much to add.")));
                    }
                    let i = t.columns.iter().position(|x| x.name == c.name).expect("found above");
                    new[i] = c.from_json(v)?;
                }
                self.update_values(t, &id, &old, &new)?;
                Ok(at(key))
            }
            ScreenEdit::Add { key, values, .. } => {
                let id = t.key(key)?;
                for (name, v) in values {
                    let n = v.as_i64().ok_or_else(|| Error::new("column.wrong_type", format!("{name} needs a whole number.")))?;
                    self.add_to(t, &id, t.column(name)?.name, n)?;
                }
                Ok(at(key))
            }
            ScreenEdit::Delete { key, .. } => self.delete_row(t, &t.key(key)?).map(|_| at(key)),
            ScreenEdit::SetSpaces { key, spaces, .. } => self.set_spaces_of(t, &t.key(key)?, spaces).map(|_| at(key)),
        }
    }
}
