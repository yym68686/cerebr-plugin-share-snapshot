import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';

const HOST = normalizeString(process.env.HOST, '0.0.0.0');
const PORT = normalizePositiveInt(process.env.PORT, 3000);
const MAX_BODY_BYTES = normalizePositiveInt(process.env.MAX_BODY_BYTES, 25 * 1024 * 1024);
const ALLOW_ANON_UPLOADS = normalizeBoolean(process.env.ALLOW_ANON_UPLOADS, true);
const UPLOAD_TOKEN = normalizeString(process.env.UPLOAD_TOKEN);
const PUBLIC_BASE_URL = normalizeString(process.env.PUBLIC_BASE_URL).replace(/\/+$/g, '');
const DB_POOL_MAX = normalizePositiveInt(process.env.DB_POOL_MAX, 10);
const DB_SSL = normalizeBoolean(process.env.DB_SSL, false);
const POOL_CONFIG = resolvePoolConfig();
const STORAGE_BACKEND = resolveStorageBackend();
const FILE_DATA_DIR = path.resolve(
    normalizeString(process.env.SNAPSHOT_DATA_DIR || process.env.DATA_DIR, './.data/snapshots')
);
const SHORT_ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const SHORT_ID_LENGTH = 5;

if (STORAGE_BACKEND === 'postgres' && !POOL_CONFIG) {
    throw new Error('DATABASE_URL or DB_* environment variables are required');
}

const pool = POOL_CONFIG ? new Pool(POOL_CONFIG) : null;

function normalizeString(value, fallback = '') {
    const normalized = String(value ?? '').trim();
    return normalized || fallback;
}

function normalizePositiveInt(value, fallback) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) {
        return fallback;
    }
    return Math.floor(numeric);
}

function normalizeBoolean(value, fallback = false) {
    if (typeof value === 'boolean') {
        return value;
    }
    if (value == null || value === '') {
        return fallback;
    }
    const normalized = String(value).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) {
        return true;
    }
    if (['0', 'false', 'no', 'off'].includes(normalized)) {
        return false;
    }
    return fallback;
}

function resolveStorageBackend() {
    const configuredBackend = normalizeString(
        process.env.SNAPSHOT_STORAGE_BACKEND || process.env.STORAGE_BACKEND
    ).toLowerCase();
    if (configuredBackend === 'file') {
        return 'file';
    }
    if (configuredBackend === 'postgres') {
        return 'postgres';
    }
    return POOL_CONFIG ? 'postgres' : 'file';
}

function normalizeDatabaseUrl(value) {
    const normalized = normalizeString(value);
    if (!normalized) {
        return '';
    }
    return normalized.replace(/^postgres(?:ql)?(?:\+[a-z0-9_+-]+)?:\/\//i, 'postgresql://');
}

function buildSslConfig() {
    return DB_SSL
        ? {
            rejectUnauthorized: false,
        }
        : undefined;
}

function resolvePoolConfig() {
    const directUrl = normalizeDatabaseUrl(
        process.env.DATABASE_URL
        || process.env.POSTGRES_URL
        || process.env.POSTGRESQL_URL
    );
    if (directUrl) {
        return {
            connectionString: directUrl,
            max: DB_POOL_MAX,
            ssl: buildSslConfig(),
        };
    }

    const host = normalizeString(process.env.DB_HOST || process.env.PGHOST);
    const port = normalizePositiveInt(process.env.DB_PORT || process.env.PGPORT, 5432);
    const database = normalizeString(process.env.DB_NAME || process.env.PGDATABASE);
    const user = normalizeString(process.env.DB_USER || process.env.PGUSER);
    const password = String(process.env.DB_PASSWORD ?? process.env.PGPASSWORD ?? '');

    if (!host || !database || !user) {
        return null;
    }

    return {
        host,
        port,
        database,
        user,
        password,
        max: DB_POOL_MAX,
        ssl: buildSslConfig(),
    };
}

function json(res, statusCode, payload, extraHeaders = {}) {
    const body = JSON.stringify(payload, null, 2);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        ...buildCorsHeaders(),
        ...extraHeaders,
    });
    res.end(body);
}

function text(res, statusCode, body, extraHeaders = {}) {
    res.writeHead(statusCode, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        ...buildCorsHeaders(),
        ...extraHeaders,
    });
    res.end(body);
}

function html(res, statusCode, body, extraHeaders = {}) {
    res.writeHead(statusCode, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        ...buildCorsHeaders(),
        ...extraHeaders,
    });
    res.end(body);
}

function buildCorsHeaders() {
    return {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Delete-Token',
    };
}

function isLocalHost(host = '') {
    return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?$/i.test(host);
}

function buildOrigin(req) {
    if (PUBLIC_BASE_URL) {
        return PUBLIC_BASE_URL;
    }

    const forwardedProto = normalizeString(req.headers['x-forwarded-proto']).split(',')[0].trim();
    const forwardedHost = normalizeString(req.headers['x-forwarded-host']).split(',')[0].trim();
    const host = normalizeString(forwardedHost || req.headers.host, `localhost:${PORT}`).split(',')[0].trim();
    const protocol = host.endsWith('.fugue.pro') || (!isLocalHost(host) && !host.endsWith('.svc.cluster.local'))
        ? 'https'
        : normalizeString(forwardedProto, 'http');
    return `${protocol}://${host}`;
}

function buildLandingPage(origin) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Cerebr Snapshot Share Service</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #171311;
      --surface: rgba(36, 29, 24, 0.9);
      --border: rgba(255, 240, 222, 0.12);
      --text: #f7efe4;
      --muted: #bdaea0;
      --accent: #f3b36b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: "Avenir Next", "Segoe UI", sans-serif;
      background:
        radial-gradient(circle at top left, rgba(243, 179, 107, 0.12), transparent 28%),
        linear-gradient(180deg, #171311, #120f0d);
      color: var(--text);
      display: grid;
      place-items: center;
      padding: 24px;
    }
    main {
      width: min(840px, 100%);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 28px;
      padding: 28px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35);
    }
    h1 {
      margin: 0 0 12px;
      font-size: clamp(32px, 5vw, 54px);
      line-height: 0.95;
    }
    p {
      margin: 0;
      color: var(--muted);
      line-height: 1.7;
      font-size: 16px;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--accent);
    }
    .grid {
      display: grid;
      gap: 16px;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      margin-top: 24px;
    }
    .card {
      border-radius: 20px;
      border: 1px solid var(--border);
      padding: 16px;
      background: rgba(255, 255, 255, 0.04);
    }
    .card strong {
      display: block;
      margin-bottom: 8px;
    }
  </style>
</head>
<body>
  <main>
    <h1>Cerebr Snapshot Share Service</h1>
    <p>This service accepts POST uploads from the Cerebr Snapshot Share plugin, stores the rendered HTML snapshot in Postgres, and returns a public short link under <code>${origin}/s/&lt;id&gt;</code>.</p>
    <div class="grid">
      <div class="card">
        <strong>Upload endpoint</strong>
        <code>POST /api/snapshots</code>
      </div>
      <div class="card">
        <strong>Delete endpoint</strong>
        <code>DELETE /api/snapshots/:id</code>
      </div>
      <div class="card">
        <strong>Health</strong>
        <code>GET /healthz</code>
      </div>
      <div class="card">
        <strong>Viewer</strong>
        <code>GET /s/:id</code>
      </div>
    </div>
  </main>
</body>
</html>`;
}

function generateId() {
    let snapshotId = '';
    for (let index = 0; index < SHORT_ID_LENGTH; index += 1) {
        const randomIndex = crypto.randomInt(0, SHORT_ID_ALPHABET.length);
        snapshotId += SHORT_ID_ALPHABET[randomIndex];
    }
    return snapshotId;
}

function generateDeleteToken() {
    return crypto.randomBytes(24).toString('hex');
}

function hashDeleteToken(value) {
    return crypto.createHash('sha256').update(String(value ?? '')).digest('hex');
}

function sanitizeSnapshotId(value) {
    const normalized = normalizeString(value);
    if (/^[a-z0-9]{5}$/.test(normalized)) {
        return normalized;
    }
    if (!/^[A-Za-z0-9_-]{6,32}$/.test(normalized)) {
        return '';
    }
    return normalized;
}

function sanitizeMetadataForResponse(payload = {}) {
    if (!payload || typeof payload !== 'object') {
        return {};
    }

    const {
        deleteTokenHash,
        html,
        ...safePayload
    } = payload;
    void deleteTokenHash;
    void html;
    return safePayload;
}

function normalizeSnapshotObject(value) {
    return value && typeof value === 'object'
        ? value
        : null;
}

function mapSnapshotRow(row = {}) {
    const createdAtValue = row.created_at instanceof Date
        ? row.created_at.toISOString()
        : normalizeString(row.created_at);

    return {
        id: normalizeString(row.id),
        filename: normalizeString(row.filename),
        createdAt: createdAtValue,
        bytes: Number(row.bytes) || 0,
        deleteTokenHash: normalizeString(row.delete_token_hash),
        snapshot: normalizeSnapshotObject(row.snapshot),
        html: typeof row.html === 'string'
            ? row.html
            : '',
    };
}

function mapSnapshotRecord(record = {}) {
    return {
        id: normalizeString(record.id),
        filename: normalizeString(record.filename),
        createdAt: normalizeString(record.createdAt),
        bytes: Number(record.bytes) || 0,
        deleteTokenHash: normalizeString(record.deleteTokenHash),
        snapshot: normalizeSnapshotObject(record.snapshot),
        html: typeof record.html === 'string'
            ? record.html
            : '',
    };
}

async function ensureFileStorageDir() {
    await fs.mkdir(FILE_DATA_DIR, {
        recursive: true,
    });
}

function getSnapshotFilePath(snapshotId) {
    return path.join(FILE_DATA_DIR, `${snapshotId}.json`);
}

async function readFileSnapshotRecord(snapshotId) {
    try {
        const rawContent = await fs.readFile(getSnapshotFilePath(snapshotId), 'utf8');
        return mapSnapshotRecord(JSON.parse(rawContent));
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return null;
        }
        throw error;
    }
}

async function writeNewFileSnapshotRecord(record) {
    await ensureFileStorageDir();
    const filePath = getSnapshotFilePath(record.id);
    let handle = null;
    try {
        handle = await fs.open(filePath, 'wx');
        await handle.writeFile(JSON.stringify(record, null, 2));
        return true;
    } catch (error) {
        if (error?.code === 'EEXIST') {
            return false;
        }
        throw error;
    } finally {
        await handle?.close();
    }
}

async function initStorage() {
    if (STORAGE_BACKEND === 'file') {
        await ensureFileStorageDir();
        return;
    }

    await pool.query(`
        CREATE TABLE IF NOT EXISTS snapshots (
            id VARCHAR(32) PRIMARY KEY,
            filename TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL,
            bytes INTEGER NOT NULL,
            delete_token_hash TEXT,
            snapshot JSONB,
            html TEXT NOT NULL
        )
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS snapshots_created_at_idx
        ON snapshots (created_at DESC)
    `);
}

async function checkStorageHealth() {
    if (STORAGE_BACKEND === 'file') {
        await ensureFileStorageDir();
        await fs.access(FILE_DATA_DIR);
        return;
    }

    await pool.query('SELECT 1');
}

async function findSnapshotRecord(snapshotId, { includeHtml = false } = {}) {
    if (STORAGE_BACKEND === 'file') {
        const record = await readFileSnapshotRecord(snapshotId);
        if (!record) {
            return null;
        }
        return includeHtml
            ? record
            : sanitizeMetadataForResponse(record);
    }

    const columns = includeHtml
        ? 'id, filename, created_at, bytes, delete_token_hash, snapshot, html'
        : 'id, filename, created_at, bytes, delete_token_hash, snapshot';
    const result = await pool.query(
        `SELECT ${columns} FROM snapshots WHERE id = $1 LIMIT 1`,
        [snapshotId]
    );

    if (!result.rows[0]) {
        return null;
    }

    return mapSnapshotRow(result.rows[0]);
}

async function deleteSnapshotRecord(snapshotId) {
    if (STORAGE_BACKEND === 'file') {
        try {
            await fs.unlink(getSnapshotFilePath(snapshotId));
            return true;
        } catch (error) {
            if (error?.code === 'ENOENT') {
                return false;
            }
            throw error;
        }
    }

    const result = await pool.query(
        'DELETE FROM snapshots WHERE id = $1 RETURNING id',
        [snapshotId]
    );
    return !!result.rows[0];
}

async function createSnapshotRecord({ filename, htmlContent, snapshot }) {
    const bytes = Buffer.byteLength(htmlContent);
    const createdAt = new Date().toISOString();
    const deleteToken = generateDeleteToken();
    const deleteTokenHash = hashDeleteToken(deleteToken);
    const normalizedSnapshot = normalizeSnapshotObject(snapshot);

    for (let attempt = 0; attempt < 12; attempt += 1) {
        const snapshotId = generateId();
        if (STORAGE_BACKEND === 'file') {
            const created = await writeNewFileSnapshotRecord({
                id: snapshotId,
                filename,
                createdAt,
                bytes,
                deleteTokenHash,
                snapshot: normalizedSnapshot,
                html: htmlContent,
            });
            if (!created) {
                continue;
            }
            return {
                id: snapshotId,
                createdAt,
                deleteToken,
            };
        }

        try {
            await pool.query(
                `
                    INSERT INTO snapshots (
                        id,
                        filename,
                        created_at,
                        bytes,
                        delete_token_hash,
                        snapshot,
                        html
                    )
                    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
                `,
                [
                    snapshotId,
                    filename,
                    createdAt,
                    bytes,
                    deleteTokenHash,
                    JSON.stringify(normalizedSnapshot),
                    htmlContent,
                ]
            );

            return {
                id: snapshotId,
                createdAt,
                deleteToken,
            };
        } catch (error) {
            if (error?.code === '23505') {
                continue;
            }
            throw error;
        }
    }

    throw new Error('Failed to allocate a unique snapshot id');
}

async function readJsonBody(req) {
    const chunks = [];
    let size = 0;

    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
            throw new Error(`Request body exceeds limit (${MAX_BODY_BYTES} bytes)`);
        }
        chunks.push(chunk);
    }

    const rawBody = Buffer.concat(chunks).toString('utf8');
    if (!rawBody) {
        return {};
    }

    try {
        return JSON.parse(rawBody);
    } catch {
        throw new Error('Request body must be valid JSON');
    }
}

function isAuthorizedUpload(req) {
    if (!UPLOAD_TOKEN) {
        return ALLOW_ANON_UPLOADS;
    }

    const authorization = normalizeString(req.headers.authorization);
    if (authorization === `Bearer ${UPLOAD_TOKEN}`) {
        return true;
    }

    return ALLOW_ANON_UPLOADS;
}

async function handleCreateSnapshot(req, res) {
    if (!isAuthorizedUpload(req)) {
        return json(res, 401, {
            error: 'Unauthorized upload',
        });
    }

    const payload = await readJsonBody(req);
    const htmlContent = typeof payload?.html === 'string' ? payload.html : '';
    const filename = normalizeString(payload?.filename, 'cerebr-snapshot.html');

    if (!htmlContent.trim()) {
        return json(res, 400, {
            error: 'Payload is missing html',
        });
    }

    if (Buffer.byteLength(htmlContent) > MAX_BODY_BYTES) {
        return json(res, 413, {
            error: 'Snapshot HTML is too large',
        });
    }

    const record = await createSnapshotRecord({
        filename,
        htmlContent,
        snapshot: payload?.snapshot,
    });
    const origin = buildOrigin(req);

    return json(res, 201, {
        id: record.id,
        shareUrl: `${origin}/s/${record.id}`,
        createdAt: record.createdAt,
        deleteToken: record.deleteToken,
    }, {
        'Cache-Control': 'no-store',
    });
}

async function handleGetSnapshotMetadata(req, res, snapshotId) {
    const safeSnapshotId = sanitizeSnapshotId(snapshotId);
    if (!safeSnapshotId) {
        return json(res, 400, {
            error: 'Invalid snapshot id',
        });
    }

    const record = await findSnapshotRecord(safeSnapshotId);
    if (!record) {
        return json(res, 404, {
            error: 'Snapshot not found',
        }, {
            'Cache-Control': 'no-store',
        });
    }

    return json(res, 200, sanitizeMetadataForResponse(record), {
        'Cache-Control': 'no-store',
    });
}

async function handleDeleteSnapshot(req, res, snapshotId) {
    const safeSnapshotId = sanitizeSnapshotId(snapshotId);
    if (!safeSnapshotId) {
        return json(res, 400, {
            error: 'Invalid snapshot id',
        }, {
            'Cache-Control': 'no-store',
        });
    }

    const metadata = await findSnapshotRecord(safeSnapshotId);
    if (!metadata) {
        return json(res, 404, {
            error: 'Snapshot not found',
        }, {
            'Cache-Control': 'no-store',
        });
    }

    const authorization = normalizeString(req.headers.authorization);
    const isAdminDelete = !!UPLOAD_TOKEN && authorization === `Bearer ${UPLOAD_TOKEN}`;
    const deleteToken = normalizeString(req.headers['x-delete-token']);
    const hasValidDeleteToken = !!(
        deleteToken
        && normalizeString(metadata.deleteTokenHash)
        && hashDeleteToken(deleteToken) === normalizeString(metadata.deleteTokenHash)
    );
    const isLegacyAnonymousDelete = !normalizeString(metadata.deleteTokenHash) && ALLOW_ANON_UPLOADS;

    if (!isAdminDelete && !hasValidDeleteToken && !isLegacyAnonymousDelete) {
        return json(res, 401, {
            error: 'Unauthorized delete',
        }, {
            'Cache-Control': 'no-store',
        });
    }

    await deleteSnapshotRecord(safeSnapshotId);

    return json(res, 200, {
        ok: true,
        id: safeSnapshotId,
        deleted: true,
    }, {
        'Cache-Control': 'no-store',
    });
}

async function handleGetSnapshotHtml(req, res, snapshotId) {
    const safeSnapshotId = sanitizeSnapshotId(snapshotId);
    if (!safeSnapshotId) {
        return text(res, 400, 'Invalid snapshot id', {
            'Cache-Control': 'no-store',
        });
    }

    const record = await findSnapshotRecord(safeSnapshotId, {
        includeHtml: true,
    });
    if (!record) {
        return html(res, 404, '<h1>Snapshot not found</h1>', {
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, noarchive',
        });
    }

    return html(res, 200, record.html, {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Robots-Tag': 'noindex, noarchive',
    });
}

const server = http.createServer(async (req, res) => {
    try {
        if (!req.url) {
            return text(res, 400, 'Missing request URL');
        }

        const requestUrl = new URL(req.url, buildOrigin(req));
        const pathname = requestUrl.pathname;

        if (req.method === 'OPTIONS') {
            res.writeHead(204, buildCorsHeaders());
            res.end();
            return;
        }

        if (req.method === 'GET' && pathname === '/') {
            return html(res, 200, buildLandingPage(buildOrigin(req)), {
                'Cache-Control': 'no-store',
            });
        }

        if (req.method === 'GET' && pathname === '/healthz') {
            await checkStorageHealth();
            return json(res, 200, {
                ok: true,
                storageBackend: STORAGE_BACKEND,
                databaseConfigured: true,
                allowAnonUploads: ALLOW_ANON_UPLOADS,
                tokenConfigured: !!UPLOAD_TOKEN,
            }, {
                'Cache-Control': 'no-store',
            });
        }

        if (req.method === 'POST' && pathname === '/api/snapshots') {
            return await handleCreateSnapshot(req, res);
        }

        if (req.method === 'GET' && pathname.startsWith('/api/snapshots/')) {
            return await handleGetSnapshotMetadata(req, res, pathname.slice('/api/snapshots/'.length));
        }

        if (req.method === 'DELETE' && pathname.startsWith('/api/snapshots/')) {
            return await handleDeleteSnapshot(req, res, pathname.slice('/api/snapshots/'.length));
        }

        if (req.method === 'GET' && pathname.startsWith('/s/')) {
            return await handleGetSnapshotHtml(req, res, pathname.slice('/s/'.length));
        }

        return json(res, 404, {
            error: 'Not found',
        }, {
            'Cache-Control': 'no-store',
        });
    } catch (error) {
        console.error('[snapshot-share] request failed', error);
        return json(res, 500, {
            error: error?.message || 'Internal server error',
        }, {
            'Cache-Control': 'no-store',
        });
    }
});

let shuttingDown = false;

async function closeResources() {
    await pool?.end();
}

function installShutdownHandler(signal) {
    process.on(signal, () => {
        if (shuttingDown) {
            return;
        }

        shuttingDown = true;
        console.log(`[snapshot-share] received ${signal}, shutting down`);

        server.close((closeError) => {
            if (closeError) {
                console.error('[snapshot-share] server close failed', closeError);
                process.exitCode = 1;
            }

            closeResources()
                .catch((error) => {
                    console.error('[snapshot-share] database shutdown failed', error);
                    process.exitCode = 1;
                })
                .finally(() => {
                    process.exit();
                });
        });

        setTimeout(() => {
            process.exit(1);
        }, 5_000).unref();
    });
}

installShutdownHandler('SIGINT');
installShutdownHandler('SIGTERM');

await initStorage();

server.listen(PORT, HOST, () => {
    console.log(`[snapshot-share] listening on http://${HOST}:${PORT}`);
    console.log(`[snapshot-share] storage backend: ${STORAGE_BACKEND}`);
    console.log(`[snapshot-share] database configured: ${POOL_CONFIG ? 'yes' : 'no'}`);
    if (STORAGE_BACKEND === 'file') {
        console.log(`[snapshot-share] file data dir: ${FILE_DATA_DIR}`);
    }
    console.log(`[snapshot-share] anonymous uploads: ${ALLOW_ANON_UPLOADS ? 'enabled' : 'disabled'}`);
});
