import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { configPathForTarget } from "./deploy-config.mjs";
import { readDeployConfig } from "./validate-deploy.mjs";
import { options, wrangler } from "./storage-common.mjs";

export const baselineName = "20261129-001.sql";
const baselineUrl = new URL(
  `../apps/worker/migrations/${baselineName}`,
  import.meta.url,
);
const legacyNames = [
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
export const migrationTableSql = `CREATE TABLE IF NOT EXISTS d1_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);`;

const normalizeSql = (sql) =>
  sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\s+/g, (part) =>
    /^\s+$/.test(part) ? "" : part,
  );

export function planBaseline(schema, records, baselineSql) {
  const database = new DatabaseSync(":memory:");
  let expected;
  try {
    database.exec(baselineSql);
    expected = database
      .prepare(
        "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'",
      )
      .all();
  } finally {
    database.close();
  }
  const applicationSchema = schema.filter(
    (item) =>
      item.name !== "d1_migrations" &&
      !item.name.startsWith("sqlite_") &&
      !item.name.startsWith("_cf_"),
  );
  const mismatches = [];
  for (const item of expected) {
    const actual = applicationSchema.find(
      (actual) => actual.name === item.name,
    );
    if (
      !actual ||
      actual.type !== item.type ||
      actual.tbl_name !== item.tbl_name ||
      normalizeSql(actual.sql) !== normalizeSql(item.sql)
    )
      mismatches.push(item.name);
  }
  for (const item of applicationSchema)
    if (!expected.some((expected) => expected.name === item.name))
      mismatches.push(item.name);
  if (mismatches.length)
    throw new Error(
      `Database schema does not match ${baselineName}: ${[...new Set(mismatches)].join(", ")}. No migration records were changed.`,
    );
  if (
    records.some(
      (record) => ![baselineName, ...legacyNames].includes(record.name),
    )
  )
    throw new Error(
      "Unknown migration records exist; refusing to replace migration history.",
    );
  const anchor =
    records.find((record) => record.name === baselineName) || records.at(-1);
  const statements = [];
  if (!anchor)
    statements.push(
      migrationTableSql,
      `INSERT INTO d1_migrations(name) VALUES ('${baselineName}');`,
    );
  else if (anchor.name !== baselineName)
    statements.push(
      `UPDATE d1_migrations SET name='${baselineName}',applied_at=CURRENT_TIMESTAMP WHERE name='${anchor.name}';`,
    );
  if (records.some((record) => legacyNames.includes(record.name)))
    statements.push(
      `DELETE FROM d1_migrations WHERE name IN (${legacyNames.map((name) => `'${name}'`).join(",")});`,
    );
  return {
    sql: statements.join("\n"),
    objectCount: expected.length,
    previousCount: records.length,
  };
}

function query(sql, target) {
  const result = JSON.parse(
    wrangler(["d1", "execute", "DB", "--command", sql, "--json"], target),
  );
  if (!Array.isArray(result) || result.some((item) => !item.success))
    throw new Error("D1 query failed; migration baseline was not verified.");
  return result.flatMap((item) => item.results);
}

export function baselineMigrations(target) {
  const config = readDeployConfig(
    readFileSync(configPathForTarget(target.target), "utf8"),
  );
  const binding = config.d1_databases?.find((item) => item.binding === "DB");
  if (
    !binding ||
    (binding.migrations_table && binding.migrations_table !== "d1_migrations")
  )
    throw new Error(
      "Expected the DB binding and standard d1_migrations table.",
    );
  const sql = readFileSync(baselineUrl, "utf8");
  const schemaQuery =
    "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'";
  const schema = query(schemaQuery, target);
  const records = schema.some((item) => item.name === "d1_migrations")
    ? query("SELECT * FROM d1_migrations ORDER BY id", target)
    : [];
  const plan = planBaseline(schema, records, sql);
  if (!plan.sql)
    return {
      changed: false,
      baseline: baselineName,
      schemaObjectsVerified: plan.objectCount,
    };
  const directory = new URL(
    "../.wrangler/migration-baselines/",
    import.meta.url,
  );
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const snapshotUrl = new URL(
    `${new Date().toISOString().replaceAll(":", "-")}.json`,
    directory,
  );
  writeFileSync(
    snapshotUrl,
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        target: target.target,
        database: { name: binding.database_name, id: binding.database_id },
        baseline: baselineName,
        baselineSha256: createHash("sha256").update(sql).digest("hex"),
        schema,
        migrations: records,
      },
      null,
      2,
    ),
    { flag: "wx", mode: 0o600 },
  );
  // Mark the verified baseline first. If a later request fails, retrying cannot
  // mistakenly replay CREATE TABLE statements against an existing database.
  query(plan.sql, target);
  const verifiedSchema = query(schemaQuery, target);
  const verifiedRecords = query(
    "SELECT * FROM d1_migrations ORDER BY id",
    target,
  );
  planBaseline(verifiedSchema, verifiedRecords, sql);
  if (verifiedRecords.length !== 1 || verifiedRecords[0].name !== baselineName)
    throw new Error(
      "Migration history was not consolidated; inspect the saved snapshot before retrying.",
    );
  return {
    changed: true,
    baseline: baselineName,
    previousRecords: plan.previousCount,
    currentRecords: 1,
    schemaObjectsVerified: plan.objectCount,
    snapshot: fileURLToPath(snapshotUrl),
  };
}

if (import.meta.main)
  console.log(JSON.stringify(baselineMigrations(options()), null, 2));
