import { expect, it } from "vitest";
import { shrinkPhoto } from "./shrink-photo";

const photo = (megabytes: number) => {
  const data = new FormData();
  data.set("image", new File([new Uint8Array(megabytes * 1024 * 1024)], "a.jpg", { type: "image/jpeg" }));
  return data;
};

it("refuses photos the server action could not receive", async () => {
  await expect(shrinkPhoto(photo(12), "image")).resolves.toBe(false);
  await expect(shrinkPhoto(photo(9), "image")).resolves.toBe(true);
  await expect(shrinkPhoto(new FormData(), "image")).resolves.toBe(true);
});
