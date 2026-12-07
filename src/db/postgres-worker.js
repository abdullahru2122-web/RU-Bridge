'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { Client, types } = require('pg');

types.setTypeParser(20, (value) => Number(value));

let clientPromise = null;

function readSupabaseCa() {
  // The Supabase Root 2021 CA is a public certificate bundled with the app.
  // Override this path only when using a different CA certificate.
  const caPath = process.env.SUPABASE_CA_CERT_PATH ||
    path.join(__dirname, 'certs', 'prod-ca-2021.crt');
  try {
    return fs.readFileSync(caPath, 'utf8');
  } catch (_) {
    throw new Error(
      'Supabase root CA certificate could not be read. Check src/db/certs/prod-ca-2021.crt or set SUPABASE_CA_CERT_PATH to a valid certificate file.'
    );
  }
}

async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const client = new Client({
        connectionString: workerData.connectionString,
        connectionTimeoutMillis: 15000,
        application_name: 'ru-bridge',
        ssl: {
          ca: readSupabaseCa(),
          rejectUnauthorized: true
        }
      });
      await client.connect();
      await client.query('CREATE SCHEMA IF NOT EXISTS ru_bridge');
      await client.query('SET search_path TO ru_bridge');
      client.on('error', () => {});
      return client;
    })().catch((error) => {
      clientPromise = null;
      throw error;
    });
  }
  return clientPromise;
}

function respond(shared, result) {
  const header = new Int32Array(shared, 0, 2);
  let bytes = Buffer.from(JSON.stringify(result));
  if (bytes.length > shared.byteLength - 8) {
    bytes = Buffer.from(JSON.stringify({
      ok: false,
      error: { message: 'The database response was too large to return to the application.' }
    }));
  }
  new Uint8Array(shared, 8, bytes.length).set(bytes);
  Atomics.store(header, 1, bytes.length);
  Atomics.store(header, 0, 1);
  Atomics.notify(header, 0, 1);
}

parentPort.on('message', async (message) => {
  try {
    let value = null;
    if (message.operation === 'close') {
      if (clientPromise) {
        try {
          const client = await clientPromise;
          await client.end();
        } catch (_) {}
      }
    } else {
      const client = await getClient();
      if (message.operation === 'exec') {
        const statements = String(message.sql || '').split(';').map((part) => part.trim()).filter(Boolean);
        if (!statements.length || !statements.every((part) => /^PRAGMA\\b/i.test(part))) {
          await client.query(message.sql);
        }
      } else {
        const result = await client.query(message.sql, message.values || []);
        if (message.operation === 'get') value = result.rows[0] || null;
        else if (message.operation === 'all') value = result.rows;
        else if (message.operation === 'run') value = { changes: Number(result.rowCount || 0), lastInsertRowid: null };
        else throw new Error('Unsupported PostgreSQL operation.');
      }
    }
    respond(message.shared, { ok: true, value });
  } catch (error) {
    respond(message.shared, {
      ok: false,
      error: { message: error?.message || 'PostgreSQL operation failed.', code: error?.code || null }
    });
  }
});
