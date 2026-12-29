//! Local-first archive CLI. All source-specific code lives under adapters.
mod adapters;
mod archive;
mod model;
mod render;
mod search;
mod sync;

use std::{
    env,
    fs::{self, File},
    io::{self, Write},
    num::NonZeroU64,
    path::{Path, PathBuf},
    process::ExitCode,
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use clap::{Args, Parser, Subcommand, ValueEnum};

use archive::{Archive, Filter};
use render::{json_line, markdown, single_line, summary};
use search::Query;

#[derive(Parser)]
#[command(
    version,
    about = "AIA · 本地 AI 对话归档",
    arg_required_else_help = true
)]
struct Cli {
    /// 归档目录，默认使用 AIA_HOME 或 ~/.local/share/aia
    #[arg(long, global = true)]
    home: Option<PathBuf>,
    /// 外部插件每次调用的超时秒数
    #[arg(long, global = true, default_value = "120")]
    plugin_timeout: NonZeroU64,
    #[command(subcommand)]
    action: Action,
}

#[derive(Args)]
struct Selection {
    /// 只查看指定来源实例
    #[arg(long)]
    source: Option<String>,
    /// 包含旧快照
    #[arg(long)]
    history: bool,
}

impl Selection {
    fn filter(&self, id: Option<i64>) -> Filter<'_> {
        Filter {
            id,
            source: self.source.as_deref(),
            history: self.history,
        }
    }
}

#[derive(Clone, Copy, ValueEnum)]
enum Format {
    Jsonl,
    Md,
}

#[derive(Subcommand)]
enum Action {
    /// 初始化本地归档
    Init,
    /// 列出插件、版本和覆盖范围（会调用外部插件的 info）
    Plugins,
    /// 注册来源，账号或工作区应分别命名
    Add {
        name: String,
        plugin: String,
        path: PathBuf,
    },
    /// 更新同一账号的来源路径，保留归档并重置文件检查点
    Relocate { name: String, path: PathBuf },
    /// 同步指定来源或所有来源
    Sync {
        name: Option<String>,
        /// 忽略文件检查点，重新读取全部输入
        #[arg(long)]
        full: bool,
    },
    /// 以 JSONL 显示来源及同步状态
    Status,
    /// 列出会话的本地快照编号、来源和标题
    List(Selection),
    /// 按字面子串搜索标题和事件正文
    Search {
        query: String,
        #[command(flatten)]
        selection: Selection,
    },
    /// 按快照编号查看内容
    Show { id: i64 },
    /// 导出到标准输出，默认 JSONL
    Export {
        id: Option<i64>,
        #[arg(long, value_enum, default_value = "jsonl")]
        format: Format,
        #[command(flatten)]
        selection: Selection,
    },
    /// 校验数据库、快照和搜索索引
    Verify,
    /// 从快照重建搜索索引
    Reindex,
    /// 创建经校验的 SQLite 在线备份
    Backup { file: PathBuf },
    /// 恢复到没有数据库的新目录，不会覆盖已有归档
    Restore { file: PathBuf },
}

fn absolute(path: &Path) -> Result<PathBuf> {
    let expanded = if let Ok(rest) = path.strip_prefix("~") {
        PathBuf::from(env::var_os("HOME").context("missing HOME")?).join(rest)
    } else {
        path.to_owned()
    };
    Ok(std::path::absolute(expanded)?)
}

fn writer_lock(home: &Path) -> Result<File> {
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(home.join("writer.lock"))?;
    file.try_lock()
        .context("another archive writer is active")?;
    Ok(file)
}

fn execute(cli: Cli, out: &mut dyn Write) -> Result<bool> {
    let home = cli
        .home
        .or_else(|| env::var_os("AIA_HOME").map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("~/.local/share/aia"));
    ensure!(!home.as_os_str().is_empty(), "empty archive directory");
    let home = absolute(&home)?;
    let path = home.join("archive.sqlite");
    let plugins = home.join("plugins");
    let registry = || adapters::discover(&plugins, Duration::from_secs(cli.plugin_timeout.get()));
    use Action::*;
    if matches!(cli.action, Plugins) {
        for (name, plugin) in registry()? {
            match plugin.info() {
                Ok(info) => {
                    write!(out, "{name} ")?;
                    json_line(out, &info)?;
                }
                Err(e) => eprintln!("{name} unavailable: {}", single_line(&format!("{e:#}"))),
            }
        }
        return Ok(true);
    }

    let writable = matches!(
        cli.action,
        Init | Add { .. } | Relocate { .. } | Sync { .. } | Reindex | Restore { .. }
    );
    if matches!(cli.action, Init | Add { .. } | Restore { .. }) {
        fs::create_dir_all(&plugins)?;
    } else {
        ensure!(
            path.try_exists()?,
            "no archive at {}, run aia init",
            path.display()
        );
    }
    let _guard = if writable {
        Some(writer_lock(&home)?)
    } else {
        None
    };
    if let Restore { file } = cli.action {
        let count = Archive::open(&absolute(&file)?, false)?.copy_to(&path)?;
        writeln!(out, "restored {count} snapshots")?;
        return Ok(true);
    }
    if matches!(cli.action, Init | Add { .. }) && !path.try_exists()? {
        Archive::initialize(&path)?;
    }
    let mut db = Archive::open(&path, writable)?;
    match cli.action {
        Init => writeln!(out, "{}", home.display())?,
        Add { name, plugin, path } => {
            ensure!(registry()?.contains_key(&plugin), "unknown plugin {plugin}");
            let path = absolute(&path)?;
            db.add(&name, &plugin, path.to_str().context("path must be UTF-8")?)?;
        }
        Relocate { name, path } => {
            db.relocate(
                &name,
                absolute(&path)?.to_str().context("path must be UTF-8")?,
            )?;
        }
        Sync { name, full } => {
            return sync::sync(&mut db, &registry()?, name.as_deref(), full, out);
        }
        Status => {
            for source in db.sources(None)? {
                json_line(out, &source)?;
            }
        }
        List(selection) => db.list(&selection.filter(None), |id, source, title| {
            summary(out, id, source, title, "")
        })?,
        Search { query, selection } => {
            ensure!(!query.is_empty(), "empty search query");
            let query = Query::new(&query);
            db.visit(&selection.filter(None), Some(&query), |item| {
                if let Some(s) = query.snippet(&item.conversation) {
                    summary(out, item.id, &item.source, &item.conversation.title, &s)?;
                }
                Ok(())
            })?;
        }
        Show { id } => db.visit(
            &Filter {
                id: Some(id),
                ..Default::default()
            },
            None,
            |item| markdown(out, &item),
        )?,
        Export {
            id,
            format,
            selection,
        } => db.visit(&selection.filter(id), None, |item| match format {
            Format::Jsonl => json_line(out, &item),
            Format::Md => markdown(out, &item),
        })?,
        Verify => writeln!(out, "ok {} snapshots", db.verify()?)?,
        Reindex => db.reindex()?,
        Backup { file } => writeln!(
            out,
            "backed up {} snapshots",
            db.copy_to(&absolute(&file)?)?
        )?,
        Plugins | Restore { .. } => unreachable!(),
    }
    Ok(true)
}

fn main() -> ExitCode {
    rustix::process::umask(rustix::fs::Mode::from_raw_mode(0o077));
    let mut out = io::BufWriter::new(io::stdout().lock());
    let result = execute(Cli::parse(), &mut out).and_then(|ok| {
        out.flush()?;
        Ok(ok)
    });
    match result {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(err)
            if err
                .downcast_ref::<io::Error>()
                .is_some_and(|e| e.kind() == io::ErrorKind::BrokenPipe) =>
        {
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("aia: {}", single_line(&format!("{err:#}")));
            ExitCode::FAILURE
        }
    }
}
