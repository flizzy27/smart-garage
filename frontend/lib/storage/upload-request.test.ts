import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signedIn: true,
  upload: vi.fn(async () => "d1"),
  restore: vi.fn(async () => ({ vehicles: 1 })),
}));
vi.mock("@/lib/auth/current-user", () => ({
  getCurrentUserId: async () => {
    if (!mocks.signedIn) throw new Error("UNAUTHORIZED");
    return "alice";
  },
}));
vi.mock("@/lib/services/documents", () => ({
  uploadVehicleDocument: mocks.upload,
  mapDocumentError: (error: Error) =>
    error.message === "FILE_TOO_LARGE" ? "fileTooLarge" : "uploadFailed",
}));
vi.mock("@/lib/export/backup", () => ({ importUserBackup: mocks.restore }));

import { POST as importBackup } from "@/app/api/import/route";
import { POST as uploadDocument } from "@/app/api/documents/route";
import { MAX_BACKUP_BYTES } from "./upload-request";

const MB = 1024 * 1024;

/** A request that records whether anything read its body. */
function post(options: { size?: number; length?: number; headers?: Record<string, string> } = {}) {
  let sent = 0;
  const size = options.size ?? 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (sent >= size) return controller.close();
        sent += MB;
        controller.enqueue(new Uint8Array(MB));
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request("http://garage.test/api", {
    method: "POST",
    body,
    headers: {
      host: "garage.test",
      "content-type": "multipart/form-data; boundary=x",
      ...(options.length ? { "content-length": String(options.length) } : {}),
      ...options.headers,
    },
    duplex: "half",
  } as RequestInit);
  return { request, bytesRead: () => sent };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.signedIn = true;
});

describe.each([
  ["document upload", uploadDocument, 26 * MB],
  ["backup import", importBackup, MAX_BACKUP_BYTES],
])("%s", (_name, handler, limit) => {
  it("rejects anonymous callers without reading the body", async () => {
    mocks.signedIn = false;
    const { request, bytesRead } = post({ size: 5 * MB });
    expect((await handler(request)).status).toBe(401);
    expect(bytesRead()).toBe(0);
  });

  it.each(["http://other.test", "http://garage.test:8080", "null"])(
    "rejects the foreign origin %s",
    async (origin) => {
      const { request, bytesRead } = post({ size: 5 * MB, headers: { origin } });
      expect((await handler(request)).status).toBe(403);
      expect(bytesRead()).toBe(0);
    },
  );

  it("rejects an announced size above the limit without reading the body", async () => {
    const { request, bytesRead } = post({ size: 5 * MB, length: limit + 1 });
    const response = await handler(request);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ ok: false, error: "fileTooLarge" });
    expect(bytesRead()).toBe(0);
  });
});

describe("document upload", () => {
  it("accepts a 25 MB file, also behind a proxy that rewrites the host", async () => {
    const form = new FormData();
    form.set("vehicleId", "v1");
    form.set("file", new File([new Uint8Array(25 * MB)], "scan.pdf", { type: "application/pdf" }));
    const request = new Request("http://internal:3000/api/documents", {
      method: "POST",
      body: form,
      headers: {
        host: "internal:3000",
        "x-forwarded-host": "garage.test",
        origin: "https://garage.test",
      },
    });
    expect(await (await uploadDocument(request)).json()).toEqual({ ok: true });
    const [input, file] = mocks.upload.mock.calls[0] as unknown as [{ vehicleId: string }, File];
    expect(input.vehicleId).toBe("v1");
    expect(file.size).toBe(25 * MB);
  });

  it("stops reading a body of unknown length at the limit", async () => {
    const { request, bytesRead } = post({ size: 60 * MB });
    expect((await uploadDocument(request)).status).toBe(413);
    expect(bytesRead()).toBeLessThanOrEqual(28 * MB);
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});

describe("backup import", () => {
  const send = (body: string) =>
    importBackup(new Request("http://garage.test/api/import", { method: "POST", body }));

  it("hands the parsed file to the restore", async () => {
    const response = await send('{"a":1}');
    expect(await response.json()).toEqual({ ok: true, summary: { vehicles: 1 } });
    expect(mocks.restore).toHaveBeenCalledWith("alice", { a: 1 });
  });

  it("names the reason when the file is unusable", async () => {
    expect(await (await send("{")).json()).toEqual({ ok: false, error: "invalidJson" });
    mocks.restore.mockRejectedValueOnce(new Error("UNSUPPORTED_BACKUP"));
    expect(await (await send("{}")).json()).toEqual({ ok: false, error: "invalidBackup" });
    mocks.restore.mockRejectedValueOnce(new Error("disk full"));
    expect(await (await send("{}")).json()).toEqual({ ok: false, error: "importFailed" });
  });
});
