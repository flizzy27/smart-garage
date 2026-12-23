/** Server Actions accept 10 MB (next.config.ts) including the other fields. */
const MAX_BYTES = 10 * 1024 * 1024 - 100 * 1024;
const SHRINK_ABOVE_BYTES = 2 * 1024 * 1024;
const MAX_EDGE = 2560;

/** Phone photos are far larger than the app shows them; GIFs would stop moving. */
async function shrink(file: File): Promise<File> {
  if (file.size <= SHRINK_ABOVE_BYTES || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d")!;
    // JPEG has no transparency and would turn it black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    // Not readable here: the size check below and the server decide.
    return file;
  }
}

/** Shrinks the photo in `field`. False means it is still too large to send. */
export async function shrinkPhoto(formData: FormData, field: string): Promise<boolean> {
  const file = formData.get(field);
  if (!(file instanceof File) || file.size === 0) return true;
  const smaller = await shrink(file);
  if (smaller !== file) formData.set(field, smaller);
  return smaller.size <= MAX_BYTES;
}
