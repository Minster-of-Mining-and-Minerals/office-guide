const dotenv = require("dotenv");
const { createHash, createHmac, timingSafeEqual } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Client } = require("pg");

dotenv.config();

const chunkSize = 10000;
const fingerprint = (rows) => {
  const digest = createHash("sha256");
  for (const row of rows) digest.update(row.data + "\n");
  return digest.digest("hex");
};

async function main() {
  const { AUDIT_MAINTENANCE_DATABASE_URL, AUDIT_INTEGRITY_KEY, AUDIT_MANIFEST_DIR } = process.env;
  if (!AUDIT_MAINTENANCE_DATABASE_URL || !AUDIT_MANIFEST_DIR || !AUDIT_INTEGRITY_KEY || AUDIT_INTEGRITY_KEY.length < 32) {
    throw new Error("Audit maintenance database, signing key and manifest directory are required");
  }
  const directory = path.resolve(AUDIT_MANIFEST_DIR);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const db = new Client({ connectionString: AUDIT_MAINTENANCE_DATABASE_URL });
  await db.connect();

  const sign = (payload) => createHmac("sha256", AUDIT_INTEGRITY_KEY).update(payload).digest("hex");
  const manifestPath = (lastId) => path.join(directory, `audit-${lastId}.json`);
  async function readManifest(lastId) {
    const { payload, signature } = JSON.parse(await fs.readFile(manifestPath(lastId), "utf8"));
    if (typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature) ||
        !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(sign(payload), "hex"))) {
      throw new Error("Invalid audit manifest signature");
    }
    return JSON.parse(payload);
  }

  async function appendFailure(checkpoint) {
    await db.query("SELECT audit_append_event($1::jsonb)", [JSON.stringify({
      event_name: "audit.integrity_failed", action: "verify", module: "audit", resource: "audit_checkpoint",
      record_id: checkpoint, description: "Audit integrity verification failed", category: "security",
      status: "FAILED", severity: "CRITICAL", error_code: "AUDIT_DIGEST_MISMATCH",
      metadata: {}, dedup_key: `integrity:${checkpoint}`,
    })]);
  }

  try {
    await db.query("SET TIME ZONE 'UTC'");
    const locked = await db.query("SELECT pg_try_advisory_lock(84571223) AS locked");
    if (!locked.rows[0].locked) return;
    const manifests = (await fs.readdir(directory)).filter((file) => /^audit-\d+\.json$/.test(file));
    const { rows: checkpoints } = await db.query("SELECT * FROM audit_checkpoints ORDER BY last_id");
    const known = new Set(checkpoints.map((checkpoint) => `audit-${checkpoint.last_id}.json`));
    for (const file of manifests) {
      if (!known.has(file)) {
        // A manifest absent from the database can indicate a deleted checkpoint
        // or a crash between publishing the file and committing the checkpoint.
        await appendFailure(file.slice(6, -5));
        throw new Error("Unmatched signed audit checkpoint");
      }
    }

    for (const checkpoint of checkpoints) {
      try {
        const proof = await readManifest(checkpoint.last_id);
        if (proof.first !== checkpoint.first_id || proof.last !== checkpoint.last_id ||
            proof.count !== checkpoint.event_count || proof.digest !== checkpoint.digest) throw new Error("Checkpoint mismatch");
        if (checkpoint.retired_at) {
          const { rows } = await db.query(
            "SELECT audit_logs.id FROM audit_logs WHERE id BETWEEN $1 AND $2 LIMIT 1",
            [proof.first, proof.last]
          );
          if (rows.length) throw new Error("Retired checkpoint contains rows");
          continue;
        }
        await db.query("BEGIN");
        const { rows } = await db.query(
          "SELECT to_jsonb(audit_logs)::text AS data FROM audit_logs WHERE id BETWEEN $1 AND $2 ORDER BY id",
          [proof.first, proof.last]
        );
        if (rows.length !== proof.count || fingerprint(rows) !== proof.digest) throw new Error("Audit digest mismatch");
        await db.query("SELECT audit_purge_batch($1)", [checkpoint.id]);
        await db.query("COMMIT");
      } catch (error) {
        await db.query("ROLLBACK");
        await appendFailure(checkpoint.last_id);
        throw error;
      }
    }

    await db.query("BEGIN");
    await db.query("SET LOCAL lock_timeout = '2s'");
    await db.query("LOCK TABLE audit_logs IN SHARE MODE");
    const { rows } = await db.query(
      "SELECT id, to_jsonb(audit_logs)::text AS data FROM audit_logs WHERE id > $1 ORDER BY id LIMIT $2",
      [checkpoints.at(-1)?.last_id ?? "0", chunkSize]
    );
    if (rows.length) {
      const proof = { first: rows[0].id, last: rows.at(-1).id, count: rows.length, digest: fingerprint(rows) };
      const payload = JSON.stringify(proof);
      await fs.writeFile(manifestPath(proof.last), JSON.stringify({ payload, signature: sign(payload) }), { flag: "wx", mode: 0o600 });
      await db.query(
        "INSERT INTO audit_checkpoints (first_id, last_id, event_count, digest) VALUES ($1,$2,$3,$4)",
        [proof.first, proof.last, proof.count, proof.digest]
      );
    }
    await db.query("COMMIT");
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Audit maintenance failed:", error.code || error.message);
  process.exitCode = 1;
});
