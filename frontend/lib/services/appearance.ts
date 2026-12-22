import { getCurrentUserId } from "@/lib/auth/current-user";
import { prisma } from "@/lib/prisma";
import {
  deleteStoredFile,
  readStoredFile,
  saveUserBackgroundImage,
} from "@/lib/storage/local";
import { isOwnBackgroundKey } from "@/lib/storage/paths";

export async function getBackgroundImageForUser(userId: string) {
  const prefs = await prisma.userPreferences.findUnique({
    where: { userId },
    select: { backgroundImageKey: true, backgroundMimeType: true },
  });
  if (
    !prefs?.backgroundMimeType ||
    !isOwnBackgroundKey(userId, prefs.backgroundImageKey)
  ) {
    return null;
  }
  return prefs;
}

export async function userHasBackgroundImage(userId: string): Promise<boolean> {
  const prefs = await getBackgroundImageForUser(userId);
  return prefs != null;
}

export async function readBackgroundImageForCurrentUser() {
  const userId = await getCurrentUserId();
  const prefs = await getBackgroundImageForUser(userId);
  if (!prefs?.backgroundImageKey) return null;

  try {
    const buffer = await readStoredFile(prefs.backgroundImageKey);
    return { buffer, mimeType: prefs.backgroundMimeType! };
  } catch {
    return null;
  }
}

export async function uploadBackgroundImage(file: File) {
  const userId = await getCurrentUserId();
  const prefs = await prisma.userPreferences.findUnique({
    where: { userId },
    select: { backgroundImageKey: true },
  });

  const saved = await saveUserBackgroundImage(userId, file);

  const oldKey = prefs?.backgroundImageKey;
  if (isOwnBackgroundKey(userId, oldKey) && oldKey !== saved.storageKey) {
    await deleteStoredFile(oldKey).catch(() => undefined);
  }

  await prisma.userPreferences.upsert({
    where: { userId },
    create: {
      userId,
      backgroundImageKey: saved.storageKey,
      backgroundMimeType: saved.mimeType,
    },
    update: {
      backgroundImageKey: saved.storageKey,
      backgroundMimeType: saved.mimeType,
    },
  });
}

export async function removeBackgroundImage() {
  const userId = await getCurrentUserId();
  const prefs = await prisma.userPreferences.findUnique({
    where: { userId },
    select: { backgroundImageKey: true },
  });

  const oldKey = prefs?.backgroundImageKey;
  if (isOwnBackgroundKey(userId, oldKey)) {
    await deleteStoredFile(oldKey).catch(() => undefined);
  }

  await prisma.userPreferences.upsert({
    where: { userId },
    create: { userId },
    update: {
      backgroundImageKey: null,
      backgroundMimeType: null,
    },
  });
}
