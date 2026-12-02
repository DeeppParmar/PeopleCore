import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.js';
import { ValidationError } from '../lib/errors.js';

let s3Client: S3Client | null = null;
let s3Available: boolean | null = null;

function getS3(): S3Client {
  if (!s3Client) {
    s3Client = new S3Client({
      region: 'us-east-1',
      endpoint: config.minioEndpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.minioAccessKey,
        secretAccessKey: config.minioSecretKey,
      },
    });
  }
  return s3Client;
}

async function isMinioReachable(): Promise<boolean> {
  if (config.appEnv === 'local' && config.databaseUrl.startsWith('pglite://')) {
    return false;
  }
  if (s3Available !== null) return s3Available;
  try {
    const client = getS3();
    await client.send(new HeadBucketCommand({ Bucket: config.minioBucket }));
    s3Available = true;
    return true;
  } catch {
    try {
      const client = getS3();
      await client.send(new CreateBucketCommand({ Bucket: config.minioBucket }));
      s3Available = true;
      return true;
    } catch {
      s3Available = false;
      return false;
    }
  }
}

export function detectAllowedMagicBytes(buffer: Buffer): 'application/pdf' | 'image/png' | 'image/jpeg' {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  throw new ValidationError('Invalid file signature: only PDF, PNG, or JPG files are permitted', 'INVALID_FILE_TYPE');
}

export async function putObject(objectKey: string, body: Buffer, contentType: string): Promise<void> {
  if (await isMinioReachable()) {
    await getS3().send(
      new PutObjectCommand({
        Bucket: config.minioBucket,
        Key: objectKey,
        Body: body,
        ContentType: contentType,
      })
    );
    return;
  }
  const dest = path.join(config.localStorageDir, objectKey);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, body);
}

export async function getObjectBuffer(objectKey: string): Promise<Buffer | null> {
  if (await isMinioReachable()) {
    const out = await getS3().send(new GetObjectCommand({ Bucket: config.minioBucket, Key: objectKey }));
    if (!out.Body) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of out.Body as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  const dest = path.join(config.localStorageDir, objectKey);
  if (!fs.existsSync(dest)) return null;
  return fs.readFileSync(dest);
}

export function signLocalDownloadToken(objectKey: string, expUnixSec: number): string {
  return crypto.createHmac('sha256', config.jwtSecret).update(`${objectKey}:${expUnixSec}`).digest('hex');
}

export function verifyLocalDownloadToken(objectKey: string, expUnixSec: number, sig: string): boolean {
  if (Date.now() / 1000 > expUnixSec) return false;
  const expected = signLocalDownloadToken(objectKey, expUnixSec);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function createPresignedDownloadUrl(objectKey: string, baseUrl: string): Promise<{ url: string; expiresInSeconds: number }> {
  const expiresInSeconds = 60;
  if (await isMinioReachable()) {
    const cmd = new GetObjectCommand({ Bucket: config.minioBucket, Key: objectKey });
    const url = await getSignedUrl(getS3(), cmd, { expiresIn: expiresInSeconds });
    return { url, expiresInSeconds };
  }
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const sig = signLocalDownloadToken(objectKey, exp);
  const url = `${baseUrl}/api/v1/documents/local-download?key=${encodeURIComponent(objectKey)}&exp=${exp}&sig=${sig}`;
  return { url, expiresInSeconds };
}
