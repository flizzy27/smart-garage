import { expect, it } from "vitest";
import { formatEuros } from "@/lib/money";
import { formatCurrency } from "./format";

it("shows both decimals unless the amount is whole", () => {
  const plain = (text: string) => text.replace(/\s/g, " ");
  expect(plain(formatCurrency(41050, "CHF", "de"))).toBe("410,50 CHF");
  expect(plain(formatCurrency(40000, "EUR", "de"))).toBe("400 €");
  expect(formatCurrency(123456, "USD", "en")).toBe("$1,234.56");
  expect(plain(formatEuros(BigInt(577950), "de"))).toBe("5.779,50 €");
  expect(formatEuros(null, "de")).toBe("—");
});
