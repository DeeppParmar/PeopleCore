import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { getPool, withTransaction } from '../db/pool.js';
import { NotFoundError, UnauthorizedError, ValidationError } from '../lib/errors.js';
import { sha256Hex, uuidSchema } from '../lib/ids.js';
import { requireRoute } from '../middleware/auth.js';
import { writeAccessAuditLog, writeAuditLog } from '../repos/auditRepo.js';
import { assertCanAccessEmployee } from '../security/policy.js';
import {
  createPresignedDownloadUrl,
  detectAllowedMagicBytes,
  getObjectBuffer,
  putObject,
  verifyLocalDownloadToken,
} from '../services/storageService.js';

export const documentsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

documentsRouter.get('/local-download', async (req, res, next) => {
  try {
    const key = z.string().min(1).parse(req.query.key);
    const exp = z.coerce.number().int().parse(req.query.exp);
    const sig = z.string().min(10).parse(req.query.sig);
    if (!verifyLocalDownloadToken(key, exp, sig)) {
      throw new UnauthorizedError('Presigned URL expired or invalid', 'PRESIGNED_URL_INVALID');
    }
    const buf = await getObjectBuffer(key);
    if (!buf) throw new NotFoundError('Stored object not found');
    if (key.endsWith('.csv')) res.setHeader('content-type', 'text/csv');
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/', requireRoute('documents.list'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const targetEmployeeId =
      typeof req.query.employee_id === 'string' && req.query.employee_id
        ? uuidSchema.parse(req.query.employee_id)
        : actor.employeeId;

    const pool = getPool();
    const client = await pool.connect();
    try {
      await assertCanAccessEmployee(client, actor, targetEmployeeId, {
        allowAllWith: ['document:all:read'],
      });
      const rows = await client.query(
        `SELECT id, employee_id, doc_type, original_filename, mime_type, size_bytes, sha256, created_at
         FROM documents WHERE employee_id = $1 ORDER BY created_at DESC`,
        [targetEmployeeId]
      );
      res.json({ items: rows.rows });
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/', requireRoute('documents.upload'), upload.single('file'), async (req, res, next) => {
  try {
    const actor = req.actor!;
    const file = req.file;
    if (!file) throw new ValidationError('Multipart file field "file" is required');

    const targetEmployeeId =
      typeof req.body?.employee_id === 'string' && req.body.employee_id
        ? uuidSchema.parse(req.body.employee_id)
        : actor.employeeId;
    const docType = z.string().min(2).max(40).parse(req.body?.doc_type ?? 'SYNTHETIC_ID');

    const pool = getPool();
    const checkClient = await pool.connect();
    try {
      await assertCanAccessEmployee(checkClient, actor, targetEmployeeId, {
        allowAllWith: ['document:all:write'],
      });
    } finally {
      checkClient.release();
    }

    const detectedMime = detectAllowedMagicBytes(file.buffer);
    const sha256 = sha256Hex(file.buffer);
    const ext = detectedMime === 'application/pdf' ? 'pdf' : detectedMime === 'image/png' ? 'png' : 'jpg';
    const objectKey = `documents/${targetEmployeeId}/${crypto.randomUUID()}.${ext}`;

    await putObject(objectKey, file.buffer, detectedMime);

    const created = await withTransaction(async (client) => {
      const r = await client.query(
        `INSERT INTO documents (employee_id, doc_type, original_filename, mime_type, size_bytes, object_key, sha256, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, employee_id, doc_type, original_filename, mime_type, size_bytes, sha256, created_at`,
        [targetEmployeeId, docType, file.originalname, detectedMime, file.size, objectKey, sha256, actor.userId]
      );
      await writeAuditLog(client, {
        actorUserId: actor.userId,
        actorRoles: actor.roles,
        action: 'DOCUMENT_UPLOADED',
        entityType: 'document',
        entityId: r.rows[0].id as string,
        diff: { doc_type: docType, mime_type: detectedMime, sha256 },
        requestId: actor.requestId,
      });
      return r.rows[0];
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/:id/download-url', requireRoute('documents.download_url'), async (req, res, next) => {
  try {
    const id = uuidSchema.parse(req.params.id);
    const actor = req.actor!;
    const pool = getPool();
    const client = await pool.connect();
    try {
      const r = await client.query<{ id: string; employee_id: string; object_key: string; original_filename: string }>(
        'SELECT id, employee_id, object_key, original_filename FROM documents WHERE id = $1',
        [id]
      );
      const doc = r.rows[0];
      if (!doc) throw new NotFoundError('Document not found');

      await assertCanAccessEmployee(client, actor, doc.employee_id, {
        allowAllWith: ['document:all:read'],
      });

      const baseUrl = `${req.protocol}://${req.get('host')}`;
      const signed = await createPresignedDownloadUrl(doc.object_key, baseUrl);

      await writeAccessAuditLog(client, actor, {
        resourceType: 'document',
        resourceId: doc.id,
        employeeId: doc.employee_id,
        action: 'ISSUE_DOCUMENT_PRESIGNED_URL',
      });

      res.json({ id: doc.id, filename: doc.original_filename, ...signed });
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});
