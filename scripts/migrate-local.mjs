import {
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { baselineName, migrationTableSql } from "./baseline-migrations.mjs";
import { options, wrangler } from "./storage-common.mjs";

const directory = new URL("../apps/worker/migrations/", import.meta.url);
const migrations = readdirSync(directory)
  .filter((name) => name.endsWith(".sql"))
  .sort();
const readMigration = (name) => readFileSync(new URL(name, directory), "utf8");
const schemaQuery =
  "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'";
const schema = (db) => db.prepare(schemaQuery).all();
const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const columns = (db, table) =>
  db
    .prepare(`PRAGMA table_info(${quote(table)})`)
    .all()
    .map((column) => column.name);

// SQLite preserves ALTER TABLE column order and identifier quoting in sqlite_schema.
// Compare complete definitions, including constraints and literals, while ignoring
// those spelling differences. Never discard constraints to make a schema match.
function normalize(sql) {
  const tokens = (
    sql.match(/'(?:[^']|'')*'|"(?:[^"]|"")*"|[A-Za-z_][A-Za-z_0-9]*|\s+|./gs) ||
    []
  )
    .filter((token) => !/^\s+$/.test(token))
    .map((token) =>
      token.startsWith("'") ? token : token.replace(/^"|"$/g, "").toLowerCase(),
    );
  if (tokens[0] !== "create" || tokens[1] !== "table") return tokens.join(" ");
  const start = tokens.indexOf("(");
  const parts = [];
  let depth = 0;
  let part = [];
  for (const token of tokens.slice(start + 1, -1)) {
    if (token === "," && depth === 0) {
      parts.push(part.join(" "));
      part = [];
    } else {
      part.push(token);
      if (token === "(") depth++;
      if (token === ")") depth--;
    }
  }
  parts.push(part.join(" "));
  return [...tokens.slice(0, start), "(", ...parts.sort(), ")"].join(" ");
}

function verifySchema(actual, expected) {
  const differences = actual.filter(
    (item) =>
      !expected.some(
        (other) =>
          item.type === other.type &&
          item.name === other.name &&
          normalize(item.sql) === normalize(other.sql),
      ),
  );
  if (differences.length || actual.length !== expected.length)
    throw new Error(
      `Unrecognized local schema: ${differences.map((item) => item.name).join(", ") || "missing schema objects"}. Database was not migrated.`,
    );
}

export function planLocalUpgrade(db) {
  const records = db
    .prepare("SELECT name FROM d1_migrations ORDER BY id")
    .all()
    .map((row) => row.name);
  const knownLegacy = [
    "0001_better_auth.sql",
    "0002_instance.sql",
    "0003_data.sql",
    "0004_oauth.sql",
    "0005_invariants.sql",
    "0006_maintenance.sql",
    "0007_personal_access_tokens.sql",
    "0008_health_ranges.sql",
    "0009_training_load_range.sql",
    "0010_activity_ids.sql",
  ];
  if (
    records.some(
      (name) => !migrations.includes(name) && !knownLegacy.includes(name),
    )
  )
    throw new Error(
      "Unknown legacy migration history; refusing to upgrade the local database.",
    );
  const reference = new DatabaseSync(":memory:");
  const statements = ["PRAGMA defer_foreign_keys=ON;"];
  try {
    reference.exec(readMigration(baselineName));
    const baseline = schema(reference);
    const actual = schema(db);
    const activityColumns = columns(db, "activities");
    const legacyActivities = !normalize(
      actual.find((item) => item.name === "activities")?.sql || "",
    ).includes("check ( id = external_activity_id )");
    const additions = {
      daily_health: [
        "stress_min",
        "stress_max",
        "body_battery_min",
        "body_battery_max",
        "hrv_weekly_avg",
        "hrv_baseline_low",
        "hrv_baseline_high",
      ],
      training_metrics: [
        "training_load_optimal_low",
        "training_load_optimal_high",
      ],
    };
    const legacyExpected = baseline.map((item) => {
      if (item.type !== "table") return item;
      let sql = item.sql;
      for (const name of additions[item.name] || []) {
        if (!columns(db, item.name).includes(name)) {
          sql = sql.replace(new RegExp(`\\b${name} REAL,?\\s*`), "");
          statements.push(
            `ALTER TABLE ${quote(item.name)} ADD COLUMN ${quote(name)} REAL;`,
          );
        }
      }
      if (item.name === "activities") {
        if (activityColumns.includes("eventType"))
          sql = sql.replace(/\)$/, ", eventType TEXT)");
        if (legacyActivities)
          sql = sql
            .replace(" CHECK (id = external_activity_id)", "")
            .replace(/\)$/, ", UNIQUE(connection_id, external_activity_id))");
      }
      return { ...item, sql };
    });
    // Some development databases already contain individual later changes.
    // Account for those only after comparing their complete schema definitions.
    for (const name of migrations.filter((name) => name !== baselineName))
      reference.exec(readMigration(name));
    const final = schema(reference);
    for (const item of actual) {
      if (
        ["activity_tracks", "public_settings"].includes(item.name) &&
        item.type === "table"
      ) {
        let expected = final.find((other) => other.name === item.name);
        if (
          item.name === "public_settings" &&
          !columns(db, item.name).includes("public_title")
        )
          expected = {
            ...expected,
            sql: expected.sql.replace(
              /, public_title TEXT NOT NULL DEFAULT 'Activity Log'/,
              "",
            ),
          };
        legacyExpected.push(expected);
      } else if (!legacyExpected.some((other) => other.name === item.name)) {
        const expected = final.find((other) => other.name === item.name);
        if (expected) legacyExpected.push(expected);
      }
    }
    // Missing indexes are safe to create; existing indexes must match exactly.
    verifySchema(
      actual,
      legacyExpected.filter(
        (item) =>
          item.type !== "index" ||
          actual.some((other) => other.name === item.name),
      ),
    );
    if (legacyActivities) {
      if (actual.some((item) => item.name === "activity_tracks"))
        throw new Error(
          "Legacy activity IDs with track summaries require manual reconciliation. Database was not migrated.",
        );
      const contentColumns = activityColumns.filter(
        (name) =>
          !["id", "connection_id", "synced_at", "eventType"].includes(name),
      );
      if (
        db
          .prepare(
            `SELECT 1 FROM activities GROUP BY external_activity_id HAVING count(DISTINCT json_array(${contentColumns.map(quote).join(",")}))>1${activityColumns.includes("eventType") ? " OR count(DISTINCT eventType)>1" : ""} LIMIT 1`,
          )
          .get() ||
        db
          .prepare(
            "SELECT 1 FROM activity_files f JOIN activities a ON a.id=f.activity_id WHERE f.status='ready' GROUP BY a.external_activity_id,f.format HAVING count(DISTINCT f.sha256)>1 LIMIT 1",
          )
          .get()
      )
        throw new Error(
          "Conflicting duplicate Garmin activities or FIT files exist across connections. Database was not migrated.",
        );
      const activityTable = baseline.find(
        (item) => item.name === "activities",
      ).sql;
      const fileTable = baseline.find(
        (item) => item.name === "activity_files",
      ).sql;
      const names = columns(db, "activity_files");
      statements.push(
        `CREATE TABLE _migration_activities AS SELECT ${activityColumns.map(quote).join(",")} FROM (SELECT *,row_number() OVER (PARTITION BY external_activity_id ORDER BY ${activityColumns.includes("eventType") ? "(eventType IS NOT NULL) DESC," : ""}synced_at DESC,id) AS _migration_rank FROM activities) WHERE _migration_rank=1;`,
        `CREATE TABLE _migration_activity_files AS SELECT ${names.map((name) => (name === "activity_id" ? "_migration_activity_id AS activity_id" : quote(name))).join(",")} FROM (SELECT f.*,a.external_activity_id AS _migration_activity_id,row_number() OVER (PARTITION BY a.external_activity_id,f.format ORDER BY CASE f.status WHEN 'ready' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,a.synced_at DESC,f.id) AS _migration_rank FROM activity_files f JOIN activities a ON a.id=f.activity_id) WHERE _migration_rank=1;`,
        "DROP TABLE activity_files;",
        "DROP TABLE activities;",
        activityColumns.includes("eventType")
          ? activityTable.replace(/\)$/, ", eventType TEXT);")
          : `${activityTable};`,
        `INSERT INTO activities (${activityColumns.map(quote).join(",")}) SELECT ${activityColumns.map((name) => quote(name === "id" ? "external_activity_id" : name)).join(",")} FROM _migration_activities;`,
        `${fileTable};`,
        `INSERT INTO activity_files (${names.map(quote).join(",")}) SELECT ${names.map(quote).join(",")} FROM _migration_activity_files;`,
        "DROP TABLE _migration_activity_files;",
        "DROP TABLE _migration_activities;",
      );
    }
    const present = {
      "20261130-001.sql": activityColumns.includes("eventType"),
      "20261130-002.sql": actual.some(
        (item) => item.name === "activity_tracks",
      ),
      "20261201-001.sql": actual.some(
        (item) => item.name === "public_settings",
      ),
      "20261210-001.sql": [
        "weather_settings",
        "activity_weather",
        "weather_cache",
      ].every((name) =>
        actual.some((item) => item.name === name && item.type === "table"),
      ),
      "20261201-002.sql": columns(db, "public_settings").includes(
        "public_title",
      ),
    };
    for (const name of migrations.filter((name) => name !== baselineName)) {
      if (!(name in present))
        throw new Error(
          `Legacy upgrade needs an explicit schema check for ${name}.`,
        );
      if (!present[name]) {
        if (records.includes(name))
          throw new Error(
            `Migration ${name} is recorded but its schema is missing.`,
          );
        statements.push(readMigration(name));
      }
    }
    for (const item of final.filter((item) => item.type === "index"))
      if (
        !actual.some((other) => other.name === item.name) ||
        (legacyActivities && item.tbl_name === "activities")
      )
        statements.push(
          `${item.sql.replace(/CREATE (UNIQUE )?INDEX /i, "CREATE $1INDEX IF NOT EXISTS ")};`,
        );
    statements.push(migrationTableSql);
    for (const name of migrations)
      statements.push(
        `INSERT INTO d1_migrations(name) VALUES ('${name}') ON CONFLICT(name) DO NOTHING;`,
      );
    statements.push(
      `DELETE FROM d1_migrations WHERE name IN (${knownLegacy.map((name) => `'${name}'`).join(",")});`,
    );
    const sql = statements.join("\n");
    // The exported database includes real rows. Validate all changes and foreign
    // keys in one transaction on that copy before sending any SQL to local D1.
    db.exec("PRAGMA foreign_keys=ON; BEGIN;");
    try {
      if (db.prepare("PRAGMA foreign_key_check").all().length)
        throw new Error(
          "Existing foreign key violations; local database was not migrated.",
        );
      db.exec(sql);
      verifySchema(schema(db), final);
      if (db.prepare("PRAGMA foreign_key_check").all().length)
        throw new Error(
          "Upgrade would violate foreign keys; local database was not migrated.",
        );
      db.exec("COMMIT;");
    } catch (error) {
      db.exec("ROLLBACK;");
      throw error;
    }
    return sql;
  } finally {
    reference.close();
  }
}

export function migrateLocal(target) {
  if (target.target !== "--local")
    throw new Error("This upgrade command only supports --local.");
  const query = (sql) =>
    JSON.parse(
      wrangler(["d1", "execute", "DB", "--command", sql, "--json"], target),
    ).flatMap((item) => {
      if (!item.success) throw new Error("Local D1 query failed.");
      return item.results;
    });
  const tables = query(
    "SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('user','d1_migrations')",
  );
  const records = tables.some((item) => item.name === "d1_migrations")
    ? query("SELECT name FROM d1_migrations")
    : [];
  if (
    tables.some((item) => item.name === "user") &&
    !records.some((item) => item.name === baselineName)
  ) {
    const backup = new URL(
      `../.wrangler/migration-baselines/${new Date().toISOString().replaceAll(":", "-")}/`,
      import.meta.url,
    );
    mkdirSync(backup, { recursive: true, mode: 0o700 });
    const snapshot = new URL("database.sql", backup);
    writeFileSync(snapshot, "", { flag: "wx", mode: 0o600 });
    wrangler(
      ["d1", "export", "DB", "--output", fileURLToPath(snapshot)],
      target,
    );
    console.log(`Local database backup: ${fileURLToPath(snapshot)}`);
    const db = new DatabaseSync(":memory:");
    let sql;
    let expected;
    try {
      db.exec(readFileSync(snapshot, "utf8"));
      db.exec(migrationTableSql);
      sql = planLocalUpgrade(db);
      expected = schema(db);
    } finally {
      db.close();
    }
    const upgrade = new URL("upgrade.sql", backup);
    writeFileSync(upgrade, sql, { flag: "wx", mode: 0o600 });
    try {
      wrangler(
        ["d1", "execute", "DB", "--file", fileURLToPath(upgrade), "--yes"],
        target,
      );
    } finally {
      unlinkSync(upgrade);
    }
    verifySchema(query(schemaQuery), expected);
    if (
      query("PRAGMA foreign_key_check").length ||
      JSON.stringify(
        query("SELECT name FROM d1_migrations ORDER BY name").map(
          (item) => item.name,
        ),
      ) !== JSON.stringify(migrations)
    )
      throw new Error(
        "Local upgrade verification failed. Inspect the saved SQL backup before retrying.",
      );
    console.log(
      "Verified legacy local schema and upgraded migration history. Application data and R2 keys preserved.",
    );
  }
  console.log(wrangler(["d1", "migrations", "apply", "DB"], target));
}

if (import.meta.main) migrateLocal(options());
