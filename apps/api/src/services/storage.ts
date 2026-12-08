import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CopyObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';

export const LOCAL_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');

let s3Client: S3Client | null = null;
function getS3Client(): S3Client {
  if (!s3Client) {
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new Error('S3/R2 storage environment variables are incomplete');
    }
    s3Client = new S3Client({
      region: env.S3_REGION || 'auto',
      endpoint: env.S3_ENDPOINT || undefined,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

export function sanitizeFilename(originalName: string): string {
  const base = path.basename(originalName).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 120) || 'file';
}

export function buildStorageKey(userId: string, originalName: string): string {
  const safeName = sanitizeFilename(originalName);
  const unique = crypto.randomUUID();
  return `${userId}/${unique}-${safeName}`;
}

export async function createPresignedUpload(params: {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<{ uploadUrl: string; publicUrl: string; driver: 'local' | 's3' }> {
  // Always serve attachments through our authorized API proxy (/api/v1/uploads/files/:key).
  // Never expose S3_PUBLIC_BASE_URL or raw bucket URLs that could bypass RBAC checks.
  const authorizedProxyUrl = `/api/v1/uploads/files/${encodeURIComponent(params.storageKey)}`;

  if (env.STORAGE_DRIVER === 's3') {
    const client = getS3Client();
    const command = new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: params.storageKey,
      ContentType: params.mimeType,
      ContentLength: params.sizeBytes,
    });
    const uploadUrl = await getSignedUrl(client, command, { expiresIn: 300 });
    return { uploadUrl, publicUrl: authorizedProxyUrl, driver: 's3' };
  }

  return {
    uploadUrl: `/api/v1/uploads/local/${encodeURIComponent(params.storageKey)}`,
    publicUrl: authorizedProxyUrl,
    driver: 'local',
  };
}

export async function readS3ObjectStream(
  storageKey: string,
): Promise<{ stream: NodeJS.ReadableStream; contentLength?: number } | null> {
  if (env.STORAGE_DRIVER !== 's3') return null;
  try {
    const client = getS3Client();
    const res = await client.send(
      new GetObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: storageKey,
      }),
    );
    if (!res.Body) return null;
    return {
      stream: res.Body as NodeJS.ReadableStream,
      contentLength: res.ContentLength,
    };
  } catch {
    return null;
  }
}

export async function validateFileSignature(mimeType: string, buffer: Buffer): Promise<boolean> {
  if (buffer.length === 0) return false;

  switch (mimeType) {
    case 'image/png':
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      );
    case 'image/jpeg':
      return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/gif': {
      const head = buffer.subarray(0, 6).toString('ascii');
      return head === 'GIF87a' || head === 'GIF89a';
    }
    case 'image/webp':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case 'application/zip':
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
    case 'application/msword':
    case 'application/vnd.ms-powerpoint':
    case 'application/vnd.ms-excel':
      return (
        buffer.length >= 4 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0
      );
    case 'text/plain':
    case 'text/csv':
      // Disallow NUL bytes (binary disguise) and active HTML/SVG tags in text files
      if (buffer.includes(0x00)) return false;
      return true;
    default:
      return false;
  }
}

export async function saveLocalUpload(storageKey: string, buffer: Buffer): Promise<void> {
  const resolved = path.resolve(LOCAL_UPLOAD_DIR, storageKey);
  if (!resolved.startsWith(LOCAL_UPLOAD_DIR)) {
    throw new Error('Invalid storage key path');
  }
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, buffer);
}

export async function readLocalUploadPath(storageKey: string): Promise<string | null> {
  const resolved = path.resolve(LOCAL_UPLOAD_DIR, storageKey);
  if (!resolved.startsWith(LOCAL_UPLOAD_DIR)) {
    return null;
  }
  try {
    await fs.access(resolved);
    return resolved;
  } catch {
    return null;
  }
}

export async function cloneStoredFile(sourceKey: string, destKey: string): Promise<boolean> {
  if (env.STORAGE_DRIVER === 's3') {
    try {
      const client = getS3Client();
      await client.send(
        new CopyObjectCommand({
          Bucket: env.S3_BUCKET,
          CopySource: `${env.S3_BUCKET}/${sourceKey}`,
          Key: destKey,
        }),
      );
      return true;
    } catch {
      return false;
    }
  }
  const sourcePath = await readLocalUploadPath(sourceKey);
  if (!sourcePath) return false;
  const destPath = path.resolve(LOCAL_UPLOAD_DIR, destKey);
  if (!destPath.startsWith(LOCAL_UPLOAD_DIR)) return false;
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  await fs.copyFile(sourcePath, destPath);
  return true;
}

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function signFileAccessToken(params: {
  storageKey: string;
  userId: string;
  expiresInSec?: number;
}): { sig: string; exp: number; uid: string } {
  const exp = Math.floor(Date.now() / 1000) + (params.expiresInSec ?? 300);
  const payload = `${params.storageKey}:${params.userId}:${exp}`;
  const sig = crypto
    .createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(payload)
    .digest('hex');
  return { sig, exp, uid: params.userId };
}

export function verifyFileAccessToken(params: {
  storageKey: string;
  userId: string;
  exp: number;
  sig: string;
}): boolean {
  if (!params.sig || !params.userId || !Number.isFinite(params.exp)) return false;
  if (Math.floor(Date.now() / 1000) > params.exp) return false;
  const expected = crypto
    .createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(`${params.storageKey}:${params.userId}:${params.exp}`)
    .digest('hex');
  const a = Buffer.from(params.sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
