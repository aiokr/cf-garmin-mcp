import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  baselineName,
  migrationTableSql,
  planBaseline,
} from "./baseline-migrations.mjs";

const sql = readFileSync(
  new URL("../apps/worker/migrations/20261129-001.sql", import.meta.url),
  "utf8",
);
const schema = (database) =>
  database
    .prepare(
      "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'",
    )
    .all();

test("consolidates only migration history after verifying the complete schema, preserving application data", () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec("PRAGMA foreign_keys=ON");
    database.exec(sql);
    database.exec(migrationTableSql);
    database.exec(`INSERT INTO d1_migrations(name) VALUES ('0001_better_auth.sql'),('0010_activity_ids.sql');
      INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt,role) VALUES ('owner','Owner','fixture@example.test',1,0,0,'owner');
      UPDATE instance_state SET owner_user_id='owner',initialized_at=1 WHERE id=1;
      INSERT INTO provider_connections(id,user_id,region,auth_type,external_user_id,status) VALUES ('connection','owner','CN','credentials','42','connected');
      INSERT INTO activities(id,connection_id,external_activity_id,sport_type,name,start_time_utc,local_date,synced_at,source_hash) VALUES ('123','connection','123','running','Run','2026-11-29T00:00:00Z','2026-11-29','2026-11-29T00:00:00Z','hash');
      INSERT INTO activity_files(id,activity_id,status) VALUES ('123_fit','123','pending');`);
    const tables = schema(database)
      .filter((item) => item.type === "table" && item.name !== "d1_migrations")
      .map((item) => item.name);
    const contents = () =>
      tables.map((name) => database.prepare(`SELECT * FROM "${name}"`).all());
    const before = contents();
    const records = database
      .prepare("SELECT * FROM d1_migrations ORDER BY id")
      .all();
    const plan = planBaseline(schema(database), records, sql);
    database.exec(plan.sql);
    assert.deepEqual(contents(), before);
    assert.deepEqual(
      database
        .prepare("SELECT name FROM d1_migrations")
        .all()
        .map((row) => row.name),
      [baselineName],
    );
    assert.equal(
      planBaseline(
        schema(database),
        database.prepare("SELECT * FROM d1_migrations ORDER BY id").all(),
        sql,
      ).sql,
      "",
    );
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    database.close();
  }
});

test("rejects missing tables, changed constraints, and unknown migration records", () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec(sql);
    const actual = schema(database);
    assert.throws(
      () =>
        planBaseline(
          actual.filter((item) => item.name !== "activities"),
          [],
          sql,
        ),
      /does not match.*activities/,
    );
    assert.throws(
      () =>
        planBaseline(
          actual.map((item) =>
            item.name === "activities"
              ? {
                  ...item,
                  sql: item.sql.replace(
                    "CHECK (id = external_activity_id)",
                    "",
                  ),
                }
              : item,
          ),
          [],
          sql,
        ),
      /does not match.*activities/,
    );
    assert.throws(
      () => planBaseline(actual, [{ name: "20261130-001.sql" }], sql),
      /Unknown migration/,
    );
  } finally {
    database.close();
  }
});

test("can mark an already matching database without a migration table and preserves SQL literal whitespace", () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec(sql);
    const plan = planBaseline(schema(database), [], sql);
    database.exec(plan.sql);
    assert.deepEqual(
      database
        .prepare("SELECT name FROM d1_migrations")
        .all()
        .map((row) => row.name),
      [baselineName],
    );
    assert.throws(
      () =>
        planBaseline(
          schema(database).map((item) =>
            item.name === "activities"
              ? { ...item, sql: item.sql.replace("'garmin'", "'gar min'") }
              : item,
          ),
          [],
          sql,
        ),
      /does not match.*activities/,
    );
  } finally {
    database.close();
  }
});
