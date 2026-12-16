import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';

const db = new Database(workerData.file);
db.pragma('busy_timeout = 5000');
db.exec('BEGIN IMMEDIATE');
Atomics.store(workerData.state, 0, 1);
Atomics.notify(workerData.state, 0);
const start = Date.now();
while (Date.now() - start < workerData.holdMs) {
  // Keep the reserved lock until the API has passed its existence check.
}
const now = new Date().toISOString();
db.prepare(
  `insert into emails (
    id, external_message_id, fingerprint, sender_name, sender_email, subject, body, received_at,
    status, version, processing_token, processing_expires_at, last_error_code, last_error_message,
    created_at, updated_at
  ) values (?, null, ?, ?, ?, ?, ?, ?, 'NEW', 1, null, null, null, null, ?, ?)`,
).run(
  workerData.id,
  workerData.fingerprint,
  workerData.senderName,
  workerData.senderEmail,
  workerData.subject,
  workerData.body,
  workerData.receivedAt,
  now,
  now,
);
db.exec('COMMIT');
parentPort.postMessage('committed');
db.close();
