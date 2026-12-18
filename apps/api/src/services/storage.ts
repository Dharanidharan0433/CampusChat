import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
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
      forcePathStyle: env.S3_FORCE_PATH_STYLE || env.S3_ENDPOINT.includes('supabase.co'),
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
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
    });
    const uploadUrl = await getSignedUrl(client, command, { expiresIn: 900 });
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
  range?: string,
): Promise<{
  stream: NodeJS.ReadableStream;
  contentLength?: number;
  contentRange?: string;
} | null> {
  if (env.STORAGE_DRIVER !== 's3') return null;
  try {
    const client = getS3Client();
    const res = await client.send(
      new GetObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: storageKey,
        ...(range ? { Range: range } : {}),
      }),
    );
    if (!res.Body) return null;
    return {
      stream: res.Body as NodeJS.ReadableStream,
      contentLength: res.ContentLength,
      contentRange: res.ContentRange,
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
    case 'audio/webm':
    case 'video/webm':
      return (
        buffer.length >= 4 &&
        buffer[0] === 0x1a &&
        buffer[1] === 0x45 &&
        buffer[2] === 0xdf &&
        buffer[3] === 0xa3
      );
    case 'audio/mp4':
    case 'audio/m4a':
    case 'video/mp4':
    case 'video/quicktime': {
      if (buffer.length < 8) return false;
      const boxType = buffer.subarray(4, 8).toString('ascii');
      if (boxType === 'ftyp') return true;
      return mimeType === 'video/quicktime' && ['moov', 'mdat', 'wide', 'free'].includes(boxType);
    }
    case 'audio/ogg':
      return buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS';
    case 'audio/wav':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WAVE'
      );
    case 'audio/mpeg':
      return (
        buffer.length >= 3 &&
        (buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
          (buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0))
      );
    case 'audio/aac':
      return (
        buffer.length >= 4 &&
        ((buffer[0] === 0xff && (buffer[1]! & 0xf6) === 0xf0) ||
          buffer.subarray(0, 4).toString('ascii') === 'ADIF' ||
          (buffer.length >= 8 && buffer.subarray(4, 8).toString('ascii') === 'ftyp'))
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
    case 'text/csv': {
      // Disallow NUL bytes (binary disguise) and active HTML/SVG tags in text files
      if (buffer.includes(0x00)) return false;
      const head = buffer.subarray(0, 512).toString('utf8').toLowerCase();
      if (head.includes('<script') || head.includes('<svg')) return false;
      return true;
    }
    default:
      return false;
  }
}

function isInsideUploadDir(resolvedPath: string): boolean {
  const normalizedRoot = LOCAL_UPLOAD_DIR.endsWith(path.sep)
    ? LOCAL_UPLOAD_DIR
    : `${LOCAL_UPLOAD_DIR}${path.sep}`;
  return resolvedPath.startsWith(normalizedRoot);
}

export async function saveLocalUpload(storageKey: string, buffer: Buffer): Promise<void> {
  const resolved = path.resolve(LOCAL_UPLOAD_DIR, storageKey);
  if (!isInsideUploadDir(resolved)) {
    throw new Error('Invalid storage key path');
  }
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, buffer);
}

export async function putS3ObjectBuffer(
  storageKey: string,
  mimeType: string,
  buffer: Buffer,
): Promise<void> {
  const client = getS3Client();
  await client.send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: storageKey,
      ContentType: mimeType,
      Body: buffer,
    }),
  );
}

export async function readLocalUploadPath(storageKey: string): Promise<string | null> {
  const resolved = path.resolve(LOCAL_UPLOAD_DIR, storageKey);
  if (!isInsideUploadDir(resolved)) {
    return null;
  }
  try {
    await fs.access(resolved);
    return resolved;
  } catch {
    return null;
  }
}

export async function deleteStoredObject(storageKey: string): Promise<void> {
  if (env.STORAGE_DRIVER === 's3') {
    try {
      const client = getS3Client();
      await client.send(
        new DeleteObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: storageKey,
        }),
      );
    } catch {
      // Best-effort S3 cleanup
    }
    return;
  }
  const resolved = path.resolve(LOCAL_UPLOAD_DIR, storageKey);
  if (!isInsideUploadDir(resolved)) return;
  await fs.unlink(resolved).catch(() => undefined);
}

export async function verifyAndHashS3Object(params: {
  storageKey: string;
  mimeType: string;
  expectedSize: number;
}): Promise<{ ok: true; sha256Hash: string } | { ok: false; reason: string }> {
  if (env.STORAGE_DRIVER !== 's3') {
    return { ok: false, reason: 'S3 driver is not active' };
  }
  const client = getS3Client();
  const head = await client.send(
    new HeadObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: params.storageKey,
    }),
  );
  if (head.ContentLength !== params.expectedSize || head.ContentLength <= 0 || head.ContentLength > env.UPLOAD_MAX_BYTES) {
    return { ok: false, reason: 'Uploaded file size does not match presigned declaration' };
  }
  const obj = await client.send(
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: params.storageKey,
    }),
  );
  if (!obj.Body) {
    return { ok: false, reason: 'Uploaded object body missing' };
  }

  const hash = crypto.createHash('sha256');
  const headerChunks: Buffer[] = [];
  let headerBytes = 0;
  let totalBytes = 0;
  const stream = obj.Body as AsyncIterable<Buffer | Uint8Array>;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > env.UPLOAD_MAX_BYTES) {
      return { ok: false, reason: 'File exceeds upload limit' };
    }
    hash.update(buf);
    if (headerBytes < 1024) {
      const slice = buf.subarray(0, 1024 - headerBytes);
      headerChunks.push(slice);
      headerBytes += slice.length;
    }
  }

  if (totalBytes !== params.expectedSize) {
    return { ok: false, reason: 'Uploaded byte stream size mismatch' };
  }
  const headerBuf = Buffer.concat(headerChunks);
  const validSig = await validateFileSignature(params.mimeType, headerBuf);
  if (!validSig) {
    return { ok: false, reason: 'File content does not match declared file type' };
  }
  return { ok: true, sha256Hash: hash.digest('hex') };
}

export async function cloneStoredFile(sourceKey: string, destKey: string): Promise<boolean> {
  if (env.STORAGE_DRIVER === 's3') {
    try {
      const client = getS3Client();
      const encodedSource = sourceKey.split('/').map(encodeURIComponent).join('/');
      await client.send(
        new CopyObjectCommand({
          Bucket: env.S3_BUCKET,
          CopySource: `${env.S3_BUCKET}/${encodedSource}`,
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
  if (!isInsideUploadDir(destPath)) return false;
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
