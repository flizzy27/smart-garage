import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { vehicleAccessWhere } from "@/lib/vehicles/access";

export async function getPrimaryVehicleForOwner(ownerUserId: string) {
  // A shared vehicle only stands in for users without one of their own.
  return (
    (await findNewestVehicle({ ownerUserId, deletedAt: null })) ??
    (await findNewestVehicle(vehicleAccessWhere(ownerUserId)))
  );
}

function findNewestVehicle(where: Prisma.VehicleWhereInput) {
  return prisma.vehicle.findFirst({
    where,
    orderBy: [{ updatedAt: "desc" }],
    include: {
      factorySpecs: true,
      currentSpecs: true,
      catalogModelYear: {
        include: {
          engine: true,
          variant: {
            include: {
              generation: { include: { series: true } },
            },
          },
        },
      },
      documents: {
        where: { purpose: "VEHICLE_IMAGE", deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
      maintenanceSchedules: {
        where: { isActive: true },
        include: { template: true },
        orderBy: [{ dueStatus: "desc" }, { nextDueAt: "asc" }],
        take: 5,
      },
    },
  });
}
