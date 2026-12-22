import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  key: "",
  read: vi.fn(async () => Buffer.from("x")),
  remove: vi.fn(async () => undefined),
}));
const document = () => ({ id: "d1", storageKey: mocks.key });

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUserId: async () => "alice" }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    userPreferences: {
      findUnique: async () => ({
        backgroundImageKey: mocks.key,
        backgroundMimeType: "image/png",
      }),
      upsert: async () => undefined,
    },
  },
}));
vi.mock("@/lib/repositories/documents", () => ({
  findAccessibleDocument: async () => document(),
  findDocumentForOwner: async () => document(),
  softDeleteDocument: async () => document(),
}));
vi.mock("@/lib/repositories/vehicles", () => ({}));
vi.mock("@/lib/storage/local", () => ({
  readStoredFile: mocks.read,
  deleteStoredFile: mocks.remove,
  saveUserBackgroundImage: async () => ({
    storageKey: "users/alice/background.jpg",
    mimeType: "image/jpeg",
  }),
}));

import {
  readBackgroundImageForCurrentUser,
  removeBackgroundImage,
  uploadBackgroundImage,
  userHasBackgroundImage,
} from "./appearance";
import { deleteVehicleDocument, getDocumentForDownload } from "./documents";

beforeEach(() => vi.clearAllMocks());

describe("background image keys", () => {
  it.each([
    "users/bob/background.png",
    "users/alice/../bob/background.png",
    "users/alice/./background.png",
    "vehicles/v1/photo.png",
  ])("ignores %s", async (key) => {
    mocks.key = key;
    expect(await userHasBackgroundImage("alice")).toBe(false);
    expect(await readBackgroundImageForCurrentUser()).toBeNull();
    await uploadBackgroundImage(new File(["x"], "x.jpg"));
    await removeBackgroundImage();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it.each(["users/alice/background.png", "users/alice/background-1a2b.png"])(
    "reads and removes the user's own %s",
    async (key) => {
      mocks.key = key;
      expect(await readBackgroundImageForCurrentUser()).not.toBeNull();
      await uploadBackgroundImage(new File(["x"], "x.jpg"));
      await removeBackgroundImage();
      expect(mocks.read).toHaveBeenCalledWith(key);
      expect(mocks.remove.mock.calls).toEqual([[key], [key]]);
    },
  );
});

describe("document keys", () => {
  it.each(["users/bob/background.png", "vehicles/./v1/a.pdf", "vehicles//v1/a.pdf"])(
    "neither serves nor deletes the file behind %s",
    async (key) => {
      mocks.key = key;
      expect(await getDocumentForDownload("d1", "alice")).toBeNull();
      await deleteVehicleDocument("d1");
      expect(mocks.remove).not.toHaveBeenCalled();
    },
  );

  it.each(["vehicles/v1/a.jpg", "vehicles/v1/documents/a.pdf"])("handles %s", async (key) => {
    mocks.key = key;
    expect(await getDocumentForDownload("d1", "alice")).not.toBeNull();
    await deleteVehicleDocument("d1");
    expect(mocks.remove).toHaveBeenCalledWith(key);
  });
});
