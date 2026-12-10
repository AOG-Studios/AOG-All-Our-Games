use crate::games::{Game, SteamMetadataImport, SteamMetadataImportSummary};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashSet;
use std::path::Path;

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let connection = Connection::open(path)?;
    connection.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS games (
             id TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             platform TEXT NOT NULL,
             app_id TEXT,
             install_path TEXT,
             executable TEXT,
             last_played TEXT,
             added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
             is_favorite INTEGER NOT NULL DEFAULT 0,
             is_subscription INTEGER NOT NULL DEFAULT 0,
             playtime_minutes INTEGER,
             genres TEXT NOT NULL DEFAULT '[]',
             tags TEXT NOT NULL DEFAULT '[]',
             operating_systems TEXT NOT NULL DEFAULT '[]',
             sorting_title TEXT,
             developers TEXT NOT NULL DEFAULT '[]',
             publishers TEXT NOT NULL DEFAULT '[]',
             release_date TEXT,
             rating INTEGER,
             cover_image TEXT,
             background_image TEXT,
             icon_image TEXT,
             metadata_edited INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS launchers (
             name TEXT PRIMARY KEY
         );
         CREATE TABLE IF NOT EXISTS collections (
             id TEXT PRIMARY KEY,
             name TEXT NOT NULL COLLATE NOCASE UNIQUE
         );
         CREATE TABLE IF NOT EXISTS collection_games (
             collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
             game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
             PRIMARY KEY (collection_id, game_id)
         );
         CREATE TABLE IF NOT EXISTS linked_accounts (
             platform TEXT PRIMARY KEY,
             account_id TEXT NOT NULL
         );",
    )?;
    let has_added_at = {
        let mut statement = connection.prepare("PRAGMA table_info(games)")?;
        let columns = statement.query_map([], |row| row.get::<_, String>(1))?;
        columns.collect::<rusqlite::Result<Vec<_>>>()?
    }
    .iter()
    .any(|column| column == "added_at");
    if !has_added_at {
        connection.execute("ALTER TABLE games ADD COLUMN added_at TEXT", [])?;
        connection.execute(
            "UPDATE games SET added_at = CURRENT_TIMESTAMP WHERE added_at IS NULL",
            [],
        )?;
    }
    let has_playtime = {
        let mut statement = connection.prepare("PRAGMA table_info(games)")?;
        let columns = statement.query_map([], |row| row.get::<_, String>(1))?;
        columns.collect::<rusqlite::Result<Vec<_>>>()?
    }
    .iter()
    .any(|column| column == "playtime_minutes");
    if !has_playtime {
        connection.execute("ALTER TABLE games ADD COLUMN playtime_minutes INTEGER", [])?;
    }
    for (column, definition) in [
        ("genres", "TEXT NOT NULL DEFAULT '[]'"),
        ("tags", "TEXT NOT NULL DEFAULT '[]'"),
        ("operating_systems", "TEXT NOT NULL DEFAULT '[]'"),
        ("sorting_title", "TEXT"),
        ("developers", "TEXT NOT NULL DEFAULT '[]'"),
        ("publishers", "TEXT NOT NULL DEFAULT '[]'"),
        ("release_date", "TEXT"),
        ("rating", "INTEGER"),
        ("cover_image", "TEXT"),
        ("background_image", "TEXT"),
        ("icon_image", "TEXT"),
        ("metadata_edited", "INTEGER NOT NULL DEFAULT 0"),
        ("is_subscription", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        if !has_game_column(&connection, column)? {
            connection.execute(
                &format!("ALTER TABLE games ADD COLUMN {column} {definition}"),
                [],
            )?;
        }
    }
    Ok(connection)
}

fn has_game_column(connection: &Connection, target: &str) -> rusqlite::Result<bool> {
    let mut statement = connection.prepare("PRAGMA table_info(games)")?;
    let columns = statement.query_map([], |row| row.get::<_, String>(1))?;
    Ok(columns
        .collect::<rusqlite::Result<Vec<_>>>()?
        .iter()
        .any(|column| column == target))
}

fn encode_string_list(values: &[String]) -> rusqlite::Result<String> {
    serde_json::to_string(values)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))
}

fn read_string_list(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<Vec<String>> {
    let value = row.get::<_, String>(index)?;
    serde_json::from_str(&value).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            index,
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })
}

pub fn steam_account_id(connection: &Connection) -> rusqlite::Result<Option<String>> {
    connection
        .query_row(
            "SELECT account_id FROM linked_accounts WHERE platform = 'Steam'",
            [],
            |row| row.get(0),
        )
        .optional()
}

pub fn set_steam_account_id(connection: &Connection, steam_id: &str) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO linked_accounts (platform, account_id) VALUES ('Steam', ?1)
         ON CONFLICT(platform) DO UPDATE SET account_id = excluded.account_id",
        [steam_id],
    )?;
    Ok(())
}

pub fn epic_account_id(connection: &Connection) -> rusqlite::Result<Option<String>> {
    connection
        .query_row(
            "SELECT account_id FROM linked_accounts WHERE platform = 'Epic Games'",
            [],
            |row| row.get(0),
        )
        .optional()
}

pub fn set_epic_account_id(connection: &Connection, account_id: &str) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO linked_accounts (platform, account_id) VALUES ('Epic Games', ?1)
         ON CONFLICT(platform) DO UPDATE SET account_id = excluded.account_id",
        [account_id],
    )?;
    Ok(())
}

pub fn synchronize_steam_games(connection: &Connection, games: &[Game]) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    transaction.execute(
        "CREATE TEMP TABLE scanned_steam_game_ids (id TEXT PRIMARY KEY)",
        [],
    )?;
    {
        let mut game_statement = transaction.prepare(
            "INSERT INTO games
             (id, title, platform, app_id, install_path, executable, last_played, is_favorite, playtime_minutes, genres, tags, operating_systems, is_subscription)
             VALUES (?1, ?2, 'Steam', ?3, NULL, NULL, ?4, 0, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
                 title = CASE WHEN games.metadata_edited != 0 THEN games.title ELSE excluded.title END,
                 last_played = CASE
                     WHEN excluded.last_played IS NULL THEN games.last_played
                     WHEN games.last_played IS NULL OR excluded.last_played > games.last_played THEN excluded.last_played
                     ELSE games.last_played
                 END,
                 playtime_minutes = COALESCE(excluded.playtime_minutes, games.playtime_minutes),
                 genres = CASE WHEN games.metadata_edited != 0 OR excluded.genres = '[]' THEN games.genres ELSE excluded.genres END,
                 tags = CASE WHEN games.metadata_edited != 0 OR excluded.tags = '[]' THEN games.tags ELSE excluded.tags END,
                 operating_systems = CASE WHEN excluded.operating_systems = '[]' THEN games.operating_systems ELSE excluded.operating_systems END,
                 is_subscription = excluded.is_subscription",
        )?;
        let mut id_statement =
            transaction.prepare("INSERT OR IGNORE INTO scanned_steam_game_ids (id) VALUES (?1)")?;
        for game in games {
            game_statement.execute(params![
                game.id,
                game.title,
                game.app_id,
                game.last_played,
                game.playtime_minutes,
                encode_string_list(&game.genres)?,
                encode_string_list(&game.tags)?,
                encode_string_list(&game.operating_systems)?,
                game.is_subscription
            ])?;
            id_statement.execute([&game.id])?;
        }
    }
    transaction.execute(
        "DELETE FROM games
         WHERE platform = 'Steam'
           AND install_path IS NULL
           AND id NOT IN (SELECT id FROM scanned_steam_game_ids)",
        [],
    )?;
    transaction.execute("DROP TABLE scanned_steam_game_ids", [])?;
    transaction.commit()
}

pub fn synchronize_epic_games(connection: &Connection, games: &[Game]) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    transaction.execute(
        "CREATE TEMP TABLE scanned_epic_game_ids (id TEXT PRIMARY KEY)",
        [],
    )?;
    {
        let mut game_statement = transaction.prepare(
            "INSERT INTO games
             (id, title, platform, app_id, install_path, executable, last_played, is_favorite, playtime_minutes, genres, tags, operating_systems)
             VALUES (?1, ?2, 'Epic Games', ?3, NULL, NULL, ?4, 0, ?5, '[]', '[]', '[]')
             ON CONFLICT(id) DO UPDATE SET
                 title = CASE WHEN games.metadata_edited != 0 THEN games.title ELSE excluded.title END,
                 last_played = COALESCE(excluded.last_played, games.last_played),
                 playtime_minutes = COALESCE(excluded.playtime_minutes, games.playtime_minutes)",
        )?;
        let mut id_statement =
            transaction.prepare("INSERT OR IGNORE INTO scanned_epic_game_ids (id) VALUES (?1)")?;
        for game in games {
            game_statement.execute(params![
                game.id,
                game.title,
                game.app_id,
                game.last_played,
                game.playtime_minutes
            ])?;
            id_statement.execute([&game.id])?;
        }
    }
    transaction.execute(
        "DELETE FROM games
         WHERE platform = 'Epic Games'
           AND install_path IS NULL
           AND id NOT IN (SELECT id FROM scanned_epic_game_ids)",
        [],
    )?;
    transaction.execute("DROP TABLE scanned_epic_game_ids", [])?;
    transaction.commit()
}

pub fn disconnect_epic(connection: &Connection) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    transaction.execute(
        "DELETE FROM games WHERE platform = 'Epic Games' AND install_path IS NULL",
        [],
    )?;
    transaction.execute(
        "DELETE FROM linked_accounts WHERE platform = 'Epic Games'",
        [],
    )?;
    transaction.commit()
}

pub fn disconnect_steam(connection: &Connection) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    transaction.execute(
        "DELETE FROM games WHERE platform = 'Steam' AND install_path IS NULL",
        [],
    )?;
    transaction.execute("DELETE FROM linked_accounts WHERE platform = 'Steam'", [])?;
    transaction.commit()
}

pub fn list_games(connection: &Connection) -> rusqlite::Result<Vec<Game>> {
    let mut statement = connection.prepare(
        "SELECT id, title, platform, app_id, install_path, executable, last_played, added_at, is_favorite, playtime_minutes, genres, tags, operating_systems,
                sorting_title, developers, publishers, release_date, rating, cover_image, background_image, icon_image, metadata_edited, is_subscription
         FROM games ORDER BY title COLLATE NOCASE",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(Game {
            id: row.get(0)?,
            title: row.get(1)?,
            platform: row.get(2)?,
            app_id: row.get(3)?,
            install_path: row.get(4)?,
            executable: row.get(5)?,
            last_played: row.get(6)?,
            added_at: row.get(7)?,
            is_favorite: row.get::<_, i64>(8)? != 0,
            is_subscription: row.get::<_, i64>(22)? != 0,
            playtime_minutes: row.get(9)?,
            genres: read_string_list(row, 10)?,
            tags: read_string_list(row, 11)?,
            operating_systems: read_string_list(row, 12)?,
            sorting_title: row.get(13)?,
            developers: read_string_list(row, 14)?,
            publishers: read_string_list(row, 15)?,
            release_date: row.get(16)?,
            rating: row.get(17)?,
            cover_image: row.get(18)?,
            background_image: row.get(19)?,
            icon_image: row.get(20)?,
            metadata_edited: row.get::<_, i64>(21)? != 0,
        })
    })?;
    rows.collect()
}

pub fn synchronize_games(
    connection: &Connection,
    games: &[Game],
    launchers: &[String],
    failed_platforms: &[String],
) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    transaction.execute(
        "CREATE TEMP TABLE scanned_game_ids (id TEXT PRIMARY KEY)",
        [],
    )?;
    transaction.execute(
        "CREATE TEMP TABLE scanned_launchers (name TEXT PRIMARY KEY)",
        [],
    )?;
    {
        let mut statement = transaction.prepare(
            "INSERT INTO games
             (id, title, platform, app_id, install_path, executable, last_played, is_favorite, playtime_minutes, genres, tags, operating_systems)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
                 title = CASE WHEN games.metadata_edited != 0 THEN games.title ELSE excluded.title END,
                 platform = excluded.platform,
                 app_id = excluded.app_id,
                 install_path = excluded.install_path,
                 executable = excluded.executable,
                 last_played = COALESCE(excluded.last_played, games.last_played),
                 playtime_minutes = COALESCE(excluded.playtime_minutes, games.playtime_minutes),
                 genres = CASE WHEN games.metadata_edited != 0 OR excluded.genres = '[]' THEN games.genres ELSE excluded.genres END,
                 tags = CASE WHEN games.metadata_edited != 0 OR excluded.tags = '[]' THEN games.tags ELSE excluded.tags END,
                 operating_systems = CASE
                     WHEN excluded.operating_systems = '[]' THEN games.operating_systems
                     WHEN games.operating_systems = '[]' THEN excluded.operating_systems
                     ELSE (
                         SELECT json_group_array(value)
                         FROM (
                             SELECT value FROM json_each(games.operating_systems)
                             UNION
                             SELECT value FROM json_each(excluded.operating_systems)
                         )
                     )
                 END",
        )?;
        let mut scanned_ids =
            transaction.prepare("INSERT OR IGNORE INTO scanned_game_ids (id) VALUES (?1)")?;
        for game in games {
            statement.execute(params![
                game.id,
                game.title,
                game.platform,
                game.app_id,
                game.install_path,
                game.executable,
                game.last_played,
                game.playtime_minutes,
                encode_string_list(&game.genres)?,
                encode_string_list(&game.tags)?,
                encode_string_list(&game.operating_systems)?
            ])?;
            scanned_ids.execute([&game.id])?;
        }
    }
    {
        let mut statement = transaction.prepare(
            "DELETE FROM games WHERE id NOT IN (SELECT id FROM scanned_game_ids)
             AND platform NOT IN (SELECT value FROM json_each(?1))
             AND NOT (
                 install_path IS NULL
                 AND (
                     (platform = 'Steam'
                         AND EXISTS (SELECT 1 FROM linked_accounts WHERE platform = 'Steam'))
                     OR (platform = 'Epic Games'
                         AND EXISTS (SELECT 1 FROM linked_accounts WHERE platform = 'Epic Games'))
                 )
             )",
        )?;
        statement.execute([serde_json::to_string(failed_platforms)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?])?;
    }
    {
        let mut statement = transaction
            .prepare("DELETE FROM launchers WHERE name NOT IN (SELECT value FROM json_each(?1))")?;
        statement.execute([serde_json::to_string(failed_platforms)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?])?;
    }
    {
        let mut statement =
            transaction.prepare("INSERT OR IGNORE INTO scanned_launchers (name) VALUES (?1)")?;
        for launcher in launchers {
            statement.execute([launcher])?;
        }
    }
    transaction.execute(
        "INSERT INTO launchers (name) SELECT name FROM scanned_launchers",
        [],
    )?;
    transaction.execute("DROP TABLE scanned_game_ids", [])?;
    transaction.execute("DROP TABLE scanned_launchers", [])?;
    transaction.commit()
}

pub fn set_favorite(connection: &Connection, id: &str, favorite: bool) -> rusqlite::Result<()> {
    let changed = connection.execute(
        "UPDATE games SET is_favorite = ?2 WHERE id = ?1",
        params![id, favorite],
    )?;
    if changed == 0 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    Ok(())
}

pub fn get_game(connection: &Connection, id: &str) -> rusqlite::Result<Game> {
    connection.query_row(
        "SELECT id, title, platform, app_id, install_path, executable, last_played, added_at, is_favorite, playtime_minutes, genres, tags, operating_systems,
                sorting_title, developers, publishers, release_date, rating, cover_image, background_image, icon_image, metadata_edited, is_subscription
         FROM games WHERE id = ?1",
        [id],
        |row| {
            Ok(Game {
                id: row.get(0)?,
                title: row.get(1)?,
                platform: row.get(2)?,
                app_id: row.get(3)?,
                install_path: row.get(4)?,
                executable: row.get(5)?,
                last_played: row.get(6)?,
                added_at: row.get(7)?,
                is_favorite: row.get::<_, i64>(8)? != 0,
                is_subscription: row.get::<_, i64>(22)? != 0,
                playtime_minutes: row.get(9)?,
                genres: read_string_list(row, 10)?,
                tags: read_string_list(row, 11)?,
                operating_systems: read_string_list(row, 12)?,
                sorting_title: row.get(13)?,
                developers: read_string_list(row, 14)?,
                publishers: read_string_list(row, 15)?,
                release_date: row.get(16)?,
                rating: row.get(17)?,
                cover_image: row.get(18)?,
                background_image: row.get(19)?,
                icon_image: row.get(20)?,
                metadata_edited: row.get::<_, i64>(21)? != 0,
            })
        },
    )
}

pub fn import_steam_metadata(
    connection: &Connection,
    imported: &SteamMetadataImport,
) -> rusqlite::Result<SteamMetadataImportSummary> {
    let transaction = connection.unchecked_transaction()?;
    let mut statement = transaction
        .prepare("SELECT id, app_id, tags, is_favorite FROM games WHERE platform = 'Steam'")?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            read_string_list(row, 2)?,
            row.get::<_, i64>(3)? != 0,
        ))
    })?;
    let games = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    drop(statement);

    let favorite_app_ids = imported
        .favorite_app_ids
        .iter()
        .map(String::as_str)
        .collect::<HashSet<_>>();
    let hidden_app_ids = imported
        .hidden_app_ids
        .iter()
        .map(String::as_str)
        .collect::<HashSet<_>>();
    let mut summary = SteamMetadataImportSummary::default();
    for (id, app_id, mut existing_tags, is_favorite) in games {
        let Some(app_id) = app_id else {
            continue;
        };
        let hidden = hidden_app_ids.contains(app_id.as_str());
        if hidden {
            summary.hidden_game_ids.push(id.clone());
        }

        let favorite = favorite_app_ids.contains(app_id.as_str());
        let mut tags_changed = false;
        if let Some(imported_tags) = imported.tags_by_app_id.get(&app_id) {
            let mut existing = existing_tags
                .iter()
                .map(|tag| tag.to_lowercase())
                .collect::<HashSet<_>>();
            for tag in imported_tags {
                if existing.insert(tag.to_lowercase()) {
                    existing_tags.push(tag.clone());
                    summary.tags_imported += 1;
                    tags_changed = true;
                }
            }
        }

        if tags_changed || (favorite && !is_favorite) {
            transaction.execute(
                "UPDATE games SET tags = ?2, is_favorite = CASE WHEN ?3 THEN 1 ELSE is_favorite END WHERE id = ?1",
                params![id, encode_string_list(&existing_tags)?, favorite],
            )?;
            summary.games_updated += 1;
            if favorite && !is_favorite {
                summary.favorites_imported += 1;
            }
        }
    }

    summary.hidden_game_ids.sort();
    transaction.commit()?;
    Ok(summary)
}

pub fn update_game_metadata(
    connection: &Connection,
    metadata: &crate::games::GameMetadata,
) -> rusqlite::Result<()> {
    let changed = connection.execute(
        "UPDATE games SET
             title = ?2,
             sorting_title = ?3,
             genres = ?4,
             developers = ?5,
             publishers = ?6,
             release_date = ?7,
             rating = ?8,
             tags = ?9,
             cover_image = ?10,
             background_image = ?11,
             icon_image = ?12,
             metadata_edited = 1
         WHERE id = ?1",
        params![
            metadata.id,
            metadata.title,
            metadata.sorting_title,
            encode_string_list(&metadata.genres)?,
            encode_string_list(&metadata.developers)?,
            encode_string_list(&metadata.publishers)?,
            metadata.release_date,
            metadata.rating,
            encode_string_list(&metadata.tags)?,
            metadata.cover_image,
            metadata.background_image,
            metadata.icon_image
        ],
    )?;
    if changed == 0 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    Ok(())
}

pub fn record_launch(connection: &Connection, id: &str) -> rusqlite::Result<()> {
    let changed = connection.execute(
        "UPDATE games SET last_played = datetime('now') WHERE id = ?1",
        [id],
    )?;
    if changed == 0 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    Ok(())
}

pub fn add_playtime_minutes(
    connection: &Connection,
    id: &str,
    minutes: u64,
) -> rusqlite::Result<()> {
    let changed = connection.execute(
        "UPDATE games
         SET playtime_minutes = COALESCE(playtime_minutes, 0) + ?2
         WHERE id = ?1",
        params![id, minutes as i64],
    )?;
    if changed == 0 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    Ok(())
}

pub fn list_launchers(connection: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut statement = connection.prepare(
        "SELECT name FROM launchers
         UNION
         SELECT platform AS name FROM linked_accounts
         ORDER BY name",
    )?;
    let rows = statement.query_map([], |row| row.get(0))?;
    rows.collect()
}

pub fn list_collections(
    connection: &Connection,
) -> rusqlite::Result<Vec<crate::games::Collection>> {
    let mut statement = connection.prepare(
        "SELECT collections.id, collections.name, collection_games.game_id
         FROM collections
         LEFT JOIN collection_games ON collection_games.collection_id = collections.id
         ORDER BY collections.name COLLATE NOCASE, collection_games.game_id",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<String>>(2)?,
        ))
    })?;
    let mut collections: Vec<crate::games::Collection> = Vec::new();
    for row in rows {
        let (id, name, game_id) = row?;
        if collections
            .last()
            .map_or(true, |collection| collection.id != id)
        {
            collections.push(crate::games::Collection {
                id,
                name,
                game_ids: Vec::new(),
            });
        }
        if let Some(game_id) = game_id {
            if let Some(collection) = collections.last_mut() {
                collection.game_ids.push(game_id);
            }
        }
    }
    Ok(collections)
}

pub fn create_collection(connection: &Connection, name: &str) -> rusqlite::Result<String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 80 {
        return Err(rusqlite::Error::InvalidParameterName(
            "Collection names must be between 1 and 80 characters".to_string(),
        ));
    }
    let id = format!(
        "collection-{:x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    connection.execute(
        "INSERT INTO collections (id, name) VALUES (?1, ?2)",
        params![id, name],
    )?;
    Ok(id)
}

pub fn delete_collection(connection: &Connection, id: &str) -> rusqlite::Result<()> {
    let changed = connection.execute("DELETE FROM collections WHERE id = ?1", [id])?;
    if changed == 0 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    Ok(())
}

pub fn set_collection_game(
    connection: &Connection,
    collection_id: &str,
    game_id: &str,
    included: bool,
) -> rusqlite::Result<()> {
    if included {
        let changed = connection.execute(
            "INSERT OR IGNORE INTO collection_games (collection_id, game_id)
             SELECT ?1, ?2
             WHERE EXISTS (SELECT 1 FROM collections WHERE id = ?1)
               AND EXISTS (SELECT 1 FROM games WHERE id = ?2)",
            params![collection_id, game_id],
        )?;
        let valid_membership = connection.query_row(
            "SELECT EXISTS (SELECT 1 FROM collections WHERE id = ?1)
             AND EXISTS (SELECT 1 FROM games WHERE id = ?2)",
            params![collection_id, game_id],
            |row| row.get::<_, bool>(0),
        )?;
        if changed == 0 && !valid_membership {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
    } else {
        connection.execute(
            "DELETE FROM collection_games WHERE collection_id = ?1 AND game_id = ?2",
            params![collection_id, game_id],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_preserves_favorites_and_play_history_but_removes_missing_games() {
        let connection = open(Path::new(":memory:")).expect("in-memory database");
        let game = Game::new(
            "Example".to_string(),
            "Steam".to_string(),
            Some("123".to_string()),
            Some("C:\\Games\\Example".to_string()),
            None,
        );
        synchronize_games(
            &connection,
            std::slice::from_ref(&game),
            &["Steam".to_string()],
            &[],
        )
        .expect("initial scan");
        set_favorite(&connection, &game.id, true).expect("favorite");
        record_launch(&connection, &game.id).expect("record play");
        synchronize_games(
            &connection,
            std::slice::from_ref(&game),
            &["Steam".to_string()],
            &[],
        )
        .expect("repeat scan");
        let saved = get_game(&connection, &game.id).expect("saved game");
        assert!(saved.is_favorite);
        assert!(saved.last_played.is_some());
        synchronize_games(&connection, &[], &[], &[]).expect("empty scan");
        assert!(list_games(&connection).expect("games").is_empty());
        assert!(list_launchers(&connection).expect("launchers").is_empty());
    }

    #[test]
    fn epic_playtime_accumulates_and_preserves_existing_minutes() {
        let connection = open(Path::new(":memory:")).expect("in-memory database");
        let game = Game::new(
            "Epic Example".to_string(),
            "Epic Games".to_string(),
            Some("epic-example".to_string()),
            Some("C:\\Games\\Epic Example".to_string()),
            None,
        );
        synchronize_games(
            &connection,
            std::slice::from_ref(&game),
            &["Epic Games".to_string()],
            &[],
        )
        .expect("Epic scan");

        add_playtime_minutes(&connection, &game.id, 95).expect("first play session");
        add_playtime_minutes(&connection, &game.id, 28).expect("second play session");

        let saved = get_game(&connection, &game.id).expect("saved game");
        assert_eq!(saved.playtime_minutes, Some(123));
    }

    #[test]
    fn edited_game_metadata_and_artwork_survive_library_scans() {
        let connection = open(Path::new(":memory:")).expect("in-memory database");
        let game = Game::new(
            "Original title".to_string(),
            "Steam".to_string(),
            Some("123".to_string()),
            Some("C:\\Games\\Example".to_string()),
            None,
        );
        synchronize_games(
            &connection,
            std::slice::from_ref(&game),
            &["Steam".to_string()],
            &[],
        )
        .expect("initial scan");
        let metadata = crate::games::GameMetadata {
            id: game.id.clone(),
            title: "Custom title".to_string(),
            sorting_title: Some("A Custom title".to_string()),
            genres: vec!["Adventure".to_string()],
            developers: vec!["AOG Studio".to_string()],
            publishers: vec!["AOG Publishing".to_string()],
            release_date: Some("2025".to_string()),
            rating: Some(5),
            tags: vec!["Co-op".to_string()],
            cover_image: Some("data:image/png;base64,YQ==".to_string()),
            background_image: Some("data:image/png;base64,Yg==".to_string()),
            icon_image: Some("data:image/png;base64,Yw==".to_string()),
        };
        update_game_metadata(&connection, &metadata).expect("save metadata");
        synchronize_games(
            &connection,
            std::slice::from_ref(&game),
            &["Steam".to_string()],
            &[],
        )
        .expect("subsequent scan");

        let saved = get_game(&connection, &game.id).expect("edited game");
        assert_eq!(saved.title, "Custom title");
        assert_eq!(saved.sorting_title.as_deref(), Some("A Custom title"));
        assert_eq!(saved.genres, vec!["Adventure".to_string()]);
        assert_eq!(saved.developers, vec!["AOG Studio".to_string()]);
        assert_eq!(saved.publishers, vec!["AOG Publishing".to_string()]);
        assert_eq!(saved.release_date.as_deref(), Some("2025"));
        assert_eq!(saved.rating, Some(5));
        assert_eq!(saved.tags, vec!["Co-op".to_string()]);
        assert_eq!(
            saved.cover_image.as_deref(),
            Some("data:image/png;base64,YQ==")
        );
        assert_eq!(
            saved.background_image.as_deref(),
            Some("data:image/png;base64,Yg==")
        );
        assert_eq!(
            saved.icon_image.as_deref(),
            Some("data:image/png;base64,Yw==")
        );
        assert!(saved.metadata_edited);
    }

    #[test]
    fn collections_preserve_membership_until_a_game_is_removed() {
        let connection = open(Path::new(":memory:")).expect("in-memory database");
        let game = Game::new(
            "Example".to_string(),
            "PC".to_string(),
            None,
            Some("C:\\Games\\Example".to_string()),
            None,
        );
        synchronize_games(&connection, &[game.clone()], &[], &[]).expect("initial scan");
        let collection_id = create_collection(&connection, "Weekend").expect("create collection");
        set_collection_game(&connection, &collection_id, &game.id, true).expect("add game");

        let collections = list_collections(&connection).expect("list collections");
        assert_eq!(collections[0].name, "Weekend");
        assert_eq!(collections[0].game_ids, vec![game.id]);

        synchronize_games(&connection, &[], &[], &[]).expect("remove game");
        assert!(list_collections(&connection).expect("list collections")[0]
            .game_ids
            .is_empty());
        delete_collection(&connection, &collection_id).expect("delete collection");
        assert!(list_collections(&connection)
            .expect("list collections")
            .is_empty());
    }

    #[test]
    fn steam_sync_merges_owned_games_and_keeps_local_installations() {
        let connection = open(Path::new(":memory:")).expect("in-memory database");
        set_steam_account_id(&connection, "76561198000000000").expect("link account");
        let mut installed = Game::new(
            "Example".to_string(),
            "Steam".to_string(),
            Some("570".to_string()),
            Some("C:\\Games\\Example".to_string()),
            None,
        );
        installed.operating_systems = vec!["Windows".to_string()];
        synchronize_games(
            &connection,
            std::slice::from_ref(&installed),
            &["Steam".to_string()],
            &[],
        )
        .expect("local scan");
        set_favorite(&connection, &installed.id, true).expect("favorite");

        let mut owned_installed = Game::new(
            "Example".to_string(),
            "Steam".to_string(),
            Some("570".to_string()),
            None,
            None,
        );
        owned_installed.is_subscription = true;
        owned_installed.playtime_minutes = Some(125);
        owned_installed.last_played = Some("2025-01-02 03:04:05".to_string());
        owned_installed.operating_systems = vec!["Windows".to_string(), "Linux".to_string()];
        let mut owned_remote = Game::new(
            "Remote title".to_string(),
            "Steam".to_string(),
            Some("730".to_string()),
            None,
            None,
        );
        owned_remote.playtime_minutes = Some(60);
        synchronize_steam_games(
            &connection,
            &[owned_installed.clone(), owned_remote.clone()],
        )
        .expect("account sync");
        synchronize_games(
            &connection,
            std::slice::from_ref(&installed),
            &["Steam".to_string()],
            &[],
        )
        .expect("local scan");

        let local = get_game(&connection, &installed.id).expect("merged installed game");
        assert_eq!(local.install_path.as_deref(), Some("C:\\Games\\Example"));
        assert!(local.is_favorite);
        assert!(local.is_subscription);
        assert_eq!(local.playtime_minutes, Some(125));
        assert_eq!(
            local.operating_systems,
            vec!["Linux".to_string(), "Windows".to_string()]
        );
        assert!(get_game(&connection, &owned_remote.id).is_ok());

        let mut missing_stats = owned_installed.clone();
        missing_stats.playtime_minutes = None;
        missing_stats.last_played = None;
        synchronize_steam_games(&connection, &[missing_stats, owned_remote.clone()])
            .expect("sync without updated playtime");
        let local = get_game(&connection, &installed.id).expect("merged game with prior stats");
        assert_eq!(local.playtime_minutes, Some(125));
        assert_eq!(local.last_played.as_deref(), Some("2025-01-02 03:04:05"));

        synchronize_steam_games(&connection, &[]).expect("remove no-longer-owned entries");
        assert!(get_game(&connection, &installed.id).is_ok());
        assert!(get_game(&connection, &owned_remote.id).is_err());
    }

    #[test]
    fn linked_steam_games_survive_launcher_scans_until_disconnect() {
        let connection = open(Path::new(":memory:")).expect("in-memory database");
        set_steam_account_id(&connection, "76561198000000000").expect("link account");
        let mut remote = Game::new(
            "Remote title".to_string(),
            "Steam".to_string(),
            Some("730".to_string()),
            None,
            None,
        );
        remote.genres = vec!["Adventure".to_string()];
        remote.operating_systems = vec!["Windows".to_string(), "Linux".to_string()];
        synchronize_steam_games(&connection, &[remote.clone()]).expect("account sync");
        synchronize_games(&connection, &[], &[], &[]).expect("launcher scan");
        let saved = get_game(&connection, &remote.id).expect("saved Steam game");
        assert_eq!(saved.genres, vec!["Adventure".to_string()]);
        assert_eq!(
            saved.operating_systems,
            vec!["Windows".to_string(), "Linux".to_string()]
        );
        assert!(list_launchers(&connection)
            .expect("linked launchers")
            .contains(&"Steam".to_string()));
        disconnect_steam(&connection).expect("disconnect");
        assert!(get_game(&connection, &remote.id).is_err());
        assert_eq!(steam_account_id(&connection).expect("account status"), None);
    }

    #[test]
    fn epic_sync_merges_owned_games_and_keeps_local_installations() {
        let connection = open(Path::new(":memory:")).expect("in-memory database");
        set_epic_account_id(&connection, "epic-account").expect("link account");
        let installed = Game::new(
            "Example".to_string(),
            "Epic Games".to_string(),
            Some("GameApp".to_string()),
            Some("C:\\Games\\Example".to_string()),
            Some("C:\\Games\\Example\\Game.exe".to_string()),
        );
        synchronize_games(
            &connection,
            std::slice::from_ref(&installed),
            &["Epic Games".to_string()],
            &[],
        )
        .expect("local scan");
        let mut remote_installed = Game::new(
            "Example".to_string(),
            "Epic Games".to_string(),
            Some("GameApp".to_string()),
            None,
            None,
        );
        remote_installed.playtime_minutes = Some(125);
        let remote_only = Game::new(
            "Remote title".to_string(),
            "Epic Games".to_string(),
            Some("RemoteApp".to_string()),
            None,
            None,
        );
        synchronize_epic_games(
            &connection,
            &[remote_installed.clone(), remote_only.clone()],
        )
        .expect("Epic account sync");

        synchronize_games(
            &connection,
            std::slice::from_ref(&installed),
            &["Epic Games".to_string()],
            &[],
        )
        .expect("local scan");
        let saved = get_game(&connection, &installed.id).expect("merged installed game");
        assert_eq!(saved.install_path.as_deref(), Some("C:\\Games\\Example"));
        assert_eq!(
            saved.executable.as_deref(),
            Some("C:\\Games\\Example\\Game.exe")
        );
        assert_eq!(saved.playtime_minutes, Some(125));
        assert!(get_game(&connection, &remote_only.id).is_ok());

        synchronize_epic_games(&connection, &[]).expect("remove no-longer-owned games");
        assert!(get_game(&connection, &installed.id).is_ok());
        assert!(get_game(&connection, &remote_only.id).is_err());
        synchronize_epic_games(&connection, &[remote_only.clone()]).expect("reimport remote game");
        disconnect_epic(&connection).expect("disconnect");
        assert!(get_game(&connection, &remote_only.id).is_err());
        assert!(get_game(&connection, &installed.id).is_ok());
        assert_eq!(epic_account_id(&connection).expect("account status"), None);
    }

    #[test]
    fn steam_metadata_import_merges_tags_favorites_and_hidden_games() {
        let connection = open(Path::new(":memory:")).expect("in-memory database");
        let mut game = Game::new(
            "Example".to_string(),
            "Steam".to_string(),
            Some("570".to_string()),
            None,
            None,
        );
        game.tags = vec!["My Tag".to_string(), "Co-op".to_string()];
        synchronize_steam_games(&connection, std::slice::from_ref(&game)).expect("Steam sync");

        let imported = SteamMetadataImport {
            favorite_app_ids: vec!["570".to_string()],
            hidden_app_ids: vec!["570".to_string()],
            tags_by_app_id: [(
                "570".to_string(),
                vec!["co-op".to_string(), "Strategy".to_string()],
            )]
            .into_iter()
            .collect(),
        };
        let summary = import_steam_metadata(&connection, &imported).expect("import local metadata");
        let saved = get_game(&connection, &game.id).expect("imported game");

        assert_eq!(summary.games_updated, 1);
        assert_eq!(summary.tags_imported, 1);
        assert_eq!(summary.favorites_imported, 1);
        assert_eq!(summary.hidden_game_ids, vec![game.id]);
        assert!(saved.is_favorite);
        assert_eq!(
            saved.tags,
            vec![
                "My Tag".to_string(),
                "Co-op".to_string(),
                "Strategy".to_string()
            ]
        );
    }
}
