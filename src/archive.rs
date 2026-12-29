use std::fs::File;
use std::path::Path;
use std::time::Duration;

use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OpenFlags, OptionalExtension, backup::Backup, params};
use tempfile::NamedTempFile;

use crate::{
    model::{Conversation, Snapshot, Source, digest},
    search::{self, Query},
};

// v0.1 used the same two tables with SQLite user_version = 0.
const BASE: &str = "
CREATE TABLE sources(
    name TEXT PRIMARY KEY, plugin TEXT NOT NULL, path TEXT NOT NULL,
    state TEXT DEFAULT 'new', last_ok TEXT, detail TEXT
);
CREATE TABLE snapshots(
    id INTEGER PRIMARY KEY, source TEXT NOT NULL REFERENCES sources(name),
    origin TEXT NOT NULL, captured TEXT NOT NULL, version TEXT NOT NULL,
    hash TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(source, origin, hash)
);
CREATE INDEX history ON snapshots(source, origin, id);";

const UPGRADE: &str = "
CREATE TABLE checkpoints(
    source TEXT NOT NULL REFERENCES sources(name), path BLOB NOT NULL,
    stamp TEXT NOT NULL, PRIMARY KEY(source, path)
);
PRAGMA user_version = 2;";

const REINDEX: &str = "
DROP TABLE IF EXISTS search_index;
CREATE VIRTUAL TABLE search_index USING fts5(title UNINDEXED, text,
    tokenize='trigram case_sensitive 1');";

pub struct Archive {
    db: Connection,
    indexed: bool,
}

struct Pending {
    origin: String,
    body: String,
    title: String,
    text: String,
}

/// Amortize SQLite's durable commit cost across small records. A single large
/// conversation is committed by itself. Parsing never holds a write transaction.
#[derive(Default)]
pub struct Batch {
    records: Vec<Pending>,
    bytes: usize,
}

impl Batch {
    pub fn push(&mut self, record: Conversation) -> Result<()> {
        record.validate()?;
        let row = Pending {
            origin: record.id.clone(),
            title: record.title.clone(),
            text: search::document(&record),
            body: record.into_body()?,
        };
        self.bytes += row.body.len() + row.text.len();
        self.records.push(row);
        Ok(())
    }

    pub fn full(&self) -> bool {
        self.records.len() >= 64 || self.bytes >= 2 * 1024 * 1024
    }
}

#[derive(Default)]
pub struct Filter<'a> {
    pub id: Option<i64>,
    pub source: Option<&'a str>,
    pub history: bool,
}

fn connect(path: &Path, writable: bool) -> Result<Connection> {
    let flags = if writable {
        OpenFlags::SQLITE_OPEN_READ_WRITE
    } else {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    };
    let db = Connection::open_with_flags(path, flags)
        .with_context(|| format!("open {} (run aia init for a new archive)", path.display()))?;
    db.busy_timeout(Duration::from_secs(30))?;
    db.execute_batch(
        "PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;",
    )?;
    Ok(db)
}

fn publish(tmp: NamedTempFile, destination: &Path) -> Result<()> {
    tmp.as_file().sync_all()?;
    tmp.persist_noclobber(destination).with_context(|| {
        format!(
            "cannot create {} without overwriting",
            destination.display()
        )
    })?;
    File::open(destination.parent().unwrap_or(Path::new(".")))?.sync_all()?;
    Ok(())
}

fn index(db: &Connection, id: i64, title: &str, text: &str) -> Result<()> {
    db.execute(
        "INSERT INTO search_index(rowid,title,text) VALUES(?,?,?)",
        params![id, title, text],
    )?;
    Ok(())
}

fn rebuild(db: &Connection) -> Result<()> {
    db.execute_batch(REINDEX)?;
    let mut stmt = db.prepare("SELECT id, body FROM snapshots")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let item: Conversation = serde_json::from_str(row.get_ref(1)?.as_str()?)?;
        index(db, row.get(0)?, &item.title, &search::document(&item))?;
    }
    Ok(())
}

impl Archive {
    /// Build beside the destination so a crash cannot leave an empty database at the live path.
    pub fn initialize(path: &Path) -> Result<()> {
        let tmp = NamedTempFile::new_in(path.parent().context("missing archive directory")?)?;
        {
            let db = connect(tmp.path(), true)?;
            db.execute_batch(BASE)?;
            db.execute_batch(UPGRADE)?;
            db.execute_batch(REINDEX)?;
        }
        publish(tmp, path)
    }

    pub fn open(path: &Path, writable: bool) -> Result<Self> {
        let mut db = connect(path, writable)?;
        db.prepare("SELECT name, plugin, path, state, last_ok, detail FROM sources")
            .context("invalid archive schema")?;
        db.prepare("SELECT id, source, origin, captured, version, hash, body FROM snapshots")
            .context("invalid archive schema")?;
        let mut version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        ensure!(
            matches!(version, 0 | 2),
            "unsupported archive schema {version}"
        );
        if writable && version == 0 {
            let tx = db.transaction()?;
            tx.execute_batch(UPGRADE)?;
            rebuild(&tx)?;
            tx.commit()?;
            version = 2;
        }
        Ok(Self {
            db,
            indexed: version == 2,
        })
    }

    pub fn add(&self, name: &str, plugin: &str, path: &str) -> Result<()> {
        ensure!(
            !name.trim().is_empty() && !name.chars().any(char::is_control),
            "source name must be nonempty and free of control characters"
        );
        self.db
            .execute(
                "INSERT INTO sources(name,plugin,path) VALUES(?,?,?)",
                params![name, plugin, path],
            )
            .context("cannot add source (name already registered?)")?;
        Ok(())
    }

    pub fn relocate(&mut self, name: &str, path: &str) -> Result<()> {
        let tx = self.db.transaction()?;
        let updated = tx.execute(
            "UPDATE sources SET path=?,state='new',last_ok=NULL,detail=NULL WHERE name=?",
            params![path, name],
        )?;
        ensure!(updated == 1, "unknown source {name}");
        tx.execute("DELETE FROM checkpoints WHERE source=?", [name])?;
        tx.commit()?;
        Ok(())
    }

    pub fn sources(&self, name: Option<&str>) -> Result<Vec<Source>> {
        let mut stmt = self.db.prepare(
            "SELECT name,plugin,path,state,last_ok,detail FROM sources
            WHERE (?1 IS NULL OR name=?1) ORDER BY name",
        )?;
        let rows = stmt.query_map([name], |r| {
            Ok(Source {
                name: r.get(0)?,
                plugin: r.get(1)?,
                path: r.get(2)?,
                state: r.get(3)?,
                last_ok: r.get(4)?,
                detail: r.get(5)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn state(&self, name: &str, state: &str, detail: Option<&str>) -> Result<()> {
        self.db.execute(
            "UPDATE sources SET state=?2,detail=?3,
            last_ok=CASE WHEN ?2='ok' THEN strftime('%Y-%m-%dT%H:%M:%SZ','now') ELSE last_ok END
            WHERE name=?1",
            params![name, state, detail],
        )?;
        Ok(())
    }

    pub fn unchanged(&self, name: &str, path: &Path, stamp: &str) -> Result<bool> {
        let saved: Option<String> = self
            .db
            .query_row(
                "SELECT stamp FROM checkpoints WHERE source=? AND path=?",
                params![name, path.as_os_str().as_encoded_bytes()],
                |r| r.get(0),
            )
            .optional()?;
        Ok(saved.as_deref() == Some(stamp))
    }

    pub fn remember(&self, name: &str, path: &Path, stamp: &str) -> Result<()> {
        self.db.execute(
            "INSERT INTO checkpoints(source,path,stamp) VALUES(?,?,?)
                ON CONFLICT(source,path) DO UPDATE SET stamp=excluded.stamp",
            params![name, path.as_os_str().as_encoded_bytes(), stamp],
        )?;
        Ok(())
    }

    pub fn save(&mut self, source: &str, version: &str, batch: Batch) -> Result<(usize, usize)> {
        let seen = batch.records.len();
        if seen == 0 {
            return Ok((0, 0));
        }
        let tx = self.db.transaction()?;
        let mut added = 0;
        {
            let mut insert = tx.prepare(
                "INSERT INTO snapshots(source,origin,captured,version,hash,body)
                VALUES(?,?,strftime('%Y-%m-%dT%H:%M:%SZ','now'),?,?,?)
                ON CONFLICT(source,origin,hash) DO NOTHING",
            )?;
            for record in batch.records {
                let hash = digest(&record.body);
                if insert.execute(params![source, record.origin, version, hash, record.body])? != 0
                {
                    index(&tx, tx.last_insert_rowid(), &record.title, &record.text)?;
                    added += 1;
                }
            }
        }
        tx.commit()?;
        Ok((seen, added))
    }

    fn rows(
        &self,
        projection: &'static str,
        filter: &Filter<'_>,
        query: Option<&Query>,
        mut receive: impl FnMut(&rusqlite::Row<'_>) -> Result<()>,
    ) -> Result<()> {
        let mut sql = format!("SELECT {projection} FROM snapshots s WHERE 1");
        let mut args: Vec<&dyn rusqlite::ToSql> = Vec::new();
        if let Some(id) = &filter.id {
            sql.push_str(" AND s.id=?");
            args.push(id);
        } else if !filter.history {
            sql.push_str(
                " AND s.id=(SELECT max(id) FROM snapshots
                WHERE source=s.source AND origin=s.origin)",
            );
        }
        if let Some(source) = &filter.source {
            sql.push_str(" AND s.source=?");
            args.push(source);
        }
        let phrase = query.and_then(Query::phrase);
        if self.indexed
            && let Some(query) = query
        {
            if let Some(value) = &phrase {
                sql.push_str(" AND s.id IN (SELECT rowid FROM search_index WHERE text MATCH ?)");
                args.push(value);
            } else {
                // One or two characters have no trigram. Scan the smaller folded
                // projection instead of decoding every conversation and raw tree.
                sql.push_str(" AND s.id IN (SELECT rowid FROM search_index WHERE instr(text,?)>0)");
                args.push(&query.0);
            }
        }
        sql.push_str(" ORDER BY s.id DESC");
        let mut stmt = self.db.prepare(&sql)?;
        let mut rows = stmt.query(&*args)?;
        let mut found = false;
        while let Some(row) = rows.next()? {
            receive(row)?;
            found = true;
        }
        ensure!(found || filter.id.is_none(), "unknown snapshot");
        Ok(())
    }

    pub fn list(
        &self,
        filter: &Filter<'_>,
        mut receive: impl FnMut(i64, &str, &str) -> Result<()>,
    ) -> Result<()> {
        let cols = if self.indexed {
            "s.id,s.source,coalesce((SELECT title FROM search_index WHERE rowid=s.id),
                json_extract(s.body,'$.title'))"
        } else {
            "s.id,s.source,json_extract(s.body,'$.title')"
        };
        self.rows(cols, filter, None, |row| {
            receive(
                row.get(0)?,
                row.get_ref(1)?.as_str()?,
                row.get_ref(2)?.as_str()?,
            )
        })
    }

    /// A single read transaction streams matching snapshots, newest first.
    pub fn visit(
        &self,
        filter: &Filter<'_>,
        query: Option<&Query>,
        mut receive: impl FnMut(Snapshot) -> Result<()>,
    ) -> Result<()> {
        self.rows(
            "id,source,origin,captured,version,hash,body,
                (SELECT plugin FROM sources WHERE name=s.source)",
            filter,
            query,
            |row| {
                let body: &str = row.get_ref(6)?.as_str()?;
                receive(Snapshot {
                    id: row.get(0)?,
                    source: row.get(1)?,
                    plugin: row.get(7)?,
                    origin: row.get(2)?,
                    captured: row.get(3)?,
                    version: row.get(4)?,
                    hash: row.get(5)?,
                    conversation: serde_json::from_str(body)?,
                })
            },
        )
    }

    pub fn reindex(&mut self) -> Result<()> {
        let tx = self.db.transaction()?;
        rebuild(&tx)?;
        tx.commit()?;
        Ok(())
    }

    pub fn verify(&self) -> Result<i64> {
        let tx = self.db.unchecked_transaction()?;
        let integrity: String = tx.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
        ensure!(
            integrity == "ok",
            "SQLite integrity check failed: {integrity}"
        );
        let mut count = 0;
        {
            let mut stmt = tx.prepare(
                "SELECT id,origin,hash,body FROM snapshots
                LEFT JOIN sources ON snapshots.source=sources.name WHERE sources.name IS NOT NULL",
            )?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let id: i64 = row.get(0)?;
                let body = row.get_ref(3)?.as_str()?;
                let item: Conversation =
                    serde_json::from_str(body).with_context(|| format!("invalid snapshot {id}"))?;
                item.validate()?;
                ensure!(
                    item.id == row.get_ref(1)?.as_str()?
                        && digest(body) == row.get_ref(2)?.as_str()?,
                    "damaged snapshot {id}"
                );
                if self.indexed {
                    let ok: bool = tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM search_index
                        WHERE rowid=? AND title=? AND text=?)",
                        params![id, item.title, search::document(&item)],
                        |r| r.get(0),
                    )?;
                    ensure!(ok, "stale index for snapshot {id}, run aia reindex");
                }
                count += 1;
            }
        }
        let total: i64 = tx.query_row("SELECT count(*) FROM snapshots", [], |r| r.get(0))?;
        ensure!(count == total, "there are snapshots without a source");
        if self.indexed {
            let indexed: i64 =
                tx.query_row("SELECT count(*) FROM search_index", [], |r| r.get(0))?;
            ensure!(indexed == total, "stale search index, run aia reindex");
        }
        tx.commit()?;
        Ok(count)
    }

    pub fn copy_to(&self, path: &Path) -> Result<i64> {
        ensure!(
            !path.try_exists()?,
            "destination already exists: {}",
            path.display()
        );
        let tmp = NamedTempFile::new_in(path.parent().context("missing destination directory")?)?;
        {
            let mut dest = connect(tmp.path(), true)?;
            let backup = Backup::new(&self.db, &mut dest)?;
            backup.run_to_completion(256, Duration::from_millis(2), None)?;
        }
        let count = Self::open(tmp.path(), false)?.verify()?;
        publish(tmp, path)?;
        Ok(count)
    }
}
