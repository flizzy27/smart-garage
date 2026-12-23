import path from "node:path";

export function getUploadRoot(): string {
  const configured = process.env.UPLOAD_DIR;
  if (configured) {
    return path.isAbsolute(configured)
      ? configured
      : path.join(/* turbopackIgnore: true */ process.cwd(), configured);
  }
  return path.join(/* turbopackIgnore: true */ process.cwd(), "..", "data", "uploads");
}

/** A typo like "25MB" must not turn the limit off: NaN compares false to any size. */
function megabytes(value: string | undefined, defaultMb: number): number {
  const mb = Number(value);
  return (Number.isFinite(mb) && mb > 0 ? mb : defaultMb) * 1024 * 1024;
}

export function getMaxImageSizeBytes(): number {
  return megabytes(process.env.MAX_IMAGE_SIZE_MB, 10);
}

export function getMaxUploadSizeBytes(): number {
  return megabytes(process.env.MAX_UPLOAD_SIZE_MB, 25);
}

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  ...ALLOWED_IMAGE_MIME_TYPES,
  "application/pdf",
]);

export function isViewableInline(mimeType: string): boolean {
  return (
    ALLOWED_IMAGE_MIME_TYPES.has(mimeType) || mimeType === "application/pdf"
  );
}

/** Resolve storage key to absolute path; rejects path traversal. */
export function resolveStoredFilePath(storageKey: string): string {
  const root = path.resolve(getUploadRoot());
  const normalizedKey = storageKey.replace(/\\/g, "/");
  if (normalizedKey.includes("..") || path.isAbsolute(normalizedKey)) {
    throw new Error("INVALID_STORAGE_KEY");
  }
  const absolutePath = path.resolve(root, normalizedKey);
  if (!absolutePath.startsWith(root + path.sep) && absolutePath !== root) {
    throw new Error("INVALID_STORAGE_KEY");
  }
  return absolutePath;
}

/**
 * Storage keys this app writes for documents and for a user's own background.
 * Older versions imported keys unchecked, so rows may still name other files.
 */
export function isDocumentKey(key: string): boolean {
  return /^vehicles\/[\w-]+\/(documents\/)?[\w-]+(\.\w+)?$/.test(key);
}

export function isOwnBackgroundKey(
  userId: string,
  key: string | null | undefined,
): key is string {
  const prefix = `users/${userId}/`;
  return Boolean(key?.startsWith(prefix) && /^[\w-]+\.\w+$/.test(key.slice(prefix.length)));
}
