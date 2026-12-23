import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withDbRetry } from "@/lib/db/retry";
import type { Deadline } from "@/lib/reminders/deadlines";

/** Inspections and policies of the given vehicles, with what was sent to the user. */
export async function listDeadlineRows(userId: string, vehicle: Prisma.VehicleWhereInput) {
  const args = {
    where: { vehicle },
    include: {
      vehicle: { select: { id: true, make: true, model: true, licensePlate: true } },
      reminderDeliveries: { where: { userId }, select: { dueAt: true, sentAt: true } },
    },
  };
  const [inspections, policies] = await Promise.all([
    prisma.vehicleInspection.findMany(args),
    prisma.insurancePolicy.findMany(args),
  ]);
  return { inspections, policies };
}

/** When the user last got any reminder about a deadline. */
export async function findLastReminderSentAt(userId: string): Promise<Date | null> {
  const { _max } = await prisma.reminderDelivery.aggregate({
    where: { userId },
    _max: { sentAt: true },
  });
  return _max.sentAt;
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
