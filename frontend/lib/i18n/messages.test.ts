import { createTranslator } from "next-intl";
import { expect, it } from "vitest";
import de from "@/messages/de.json";
import en from "@/messages/en.json";

const days = (locale: "de" | "en", namespace: "reminders" | "maintenance") => {
  const t = createTranslator({ locale, messages: locale === "de" ? de : en, namespace });
  return [
    ...[0, 1, 5].map((count) => t("dueInDays", { days: count })),
    ...[1, 5].map((count) => t("overdueByDays", { days: count })),
  ];
};

it.each(["reminders", "maintenance"] as const)("names due and overdue days in %s", (namespace) => {
  expect(days("de", namespace)).toEqual([
    "heute", "in 1 Tag", "in 5 Tagen", "1 Tag überfällig", "5 Tage überfällig",
  ]);
  expect(days("en", namespace)).toEqual([
    "today", "in 1 day", "in 5 days", "1 day overdue", "5 days overdue",
  ]);
});

it("addresses the user informally in German", () => {
  expect(JSON.stringify(de).match(/[^"]*\b(Sie|Ihnen|Ihr(e[mnrs]?)?)\b[^"]*/g)).toBeNull();
});
