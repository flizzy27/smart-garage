import { prisma } from "@/lib/prisma";
import { withDbRetry } from "@/lib/db/retry";
import type { Deadline } from "@/lib/reminders/deadlines";
import { vehicleEditWhere } from "@/lib/vehicles/access";

/** Inspections and policies of all vehicles the user owns or may edit. */
export async function listDeadlineRowsForReminders(userId: string) {
  const args = {
    where: { vehicle: vehicleEditWhere(userId) },
    include: {
      vehicle: { select: { make: true, model: true, licensePlate: true } },
      reminderDeliveries: { where: { userId }, select: { dueAt: true, sentAt: true } },
    },
  };
  const [inspections, policies] = await Promise.all([
    prisma.vehicleInspection.findMany(args),
    prisma.insurancePolicy.findMany(args),
  ]);
  return { inspections, policies };
}

export async function markRemindersSent(userId: string, deadlines: Deadline[], sentAt: Date) {
  return withDbRetry(() =>
    prisma.$transaction(
      deadlines.map(({ kind, id, dueAt }) => {
        const reference = kind === "INSURANCE" ? { insurancePolicyId: id } : { inspectionId: id };
        return prisma.reminderDelivery.upsert({
          where:
            kind === "INSURANCE"
              ? { userId_insurancePolicyId: { userId, insurancePolicyId: id } }
              : { userId_inspectionId: { userId, inspectionId: id } },
          create: { userId, ...reference, dueAt, sentAt },
          update: { dueAt, sentAt },
        });
      }),
    ),
  );
}
