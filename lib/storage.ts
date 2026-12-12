type UploadOptions = {
  contentType?: string;
  upsert?: boolean;
  cacheControl?: string;
  metadata?: Record<string, string> | null;
};

const STORAGE_UNCONFIGURED_MESSAGE =
  "S3/R2 object storage is not configured; use Vercel Blob storage (lib/blob-storage.ts) instead.";

function unconfiguredStorageError(): Error {
  return new Error(STORAGE_UNCONFIGURED_MESSAGE);
}

export async function storageUpload(
  _bucket: string,
  _path: string,
  _content: Blob | File | ArrayBuffer | Uint8Array,
  _options?: UploadOptions,
): Promise<{ path: string; fullPath: string }> {
  void _bucket;
  void _path;
  void _content;
  void _options;
  throw unconfiguredStorageError();
}

export async function storageDownload(_bucket: string, _path: string): Promise<Blob> {
  void _bucket;
  void _path;
  throw unconfiguredStorageError();
}

export async function storageRemove(_bucket: string, _paths: string[]): Promise<Array<{ path: string }>> {
  void _bucket;
  void _paths;
  throw unconfiguredStorageError();
}

export async function storageList(_bucket: string, _prefix = "", _limit = 100): Promise<unknown[]> {
  void _bucket;
  void _prefix;
  void _limit;
  throw unconfiguredStorageError();
}

export async function storageSignedUrl(
  _bucket: string,
  _path: string,
  _expiresIn = 60,
): Promise<string> {
  void _bucket;
  void _path;
  void _expiresIn;
  throw unconfiguredStorageError();
}

export async function storageUpdate(
  bucket: string,
  path: string,
  content: Blob | File | ArrayBuffer | Uint8Array,
  options?: UploadOptions,
): Promise<{ path: string; fullPath: string }> {
  return storageUpload(bucket, path, content, {
    ...(options ?? {}),
    upsert: true,
  });
}
