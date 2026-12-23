import { FuelQuickAdd } from "@/components/dashboard/FuelQuickAdd";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { getPrimaryVehicleForOwner } from "@/lib/repositories/dashboard";
import { getQuickFuelEnabled } from "@/lib/repositories/preferences";
import { listVehicleOptions } from "@/lib/repositories/vehicles";

export async function FuelQuickAddCard() {
  const ownerUserId = await getCurrentUserId();
  const [options, primaryVehicle, quickFuelEnabled] = await Promise.all([
    listVehicleOptions(ownerUserId),
    getPrimaryVehicleForOwner(ownerUserId),
    getQuickFuelEnabled(ownerUserId),
  ]);

  if (!quickFuelEnabled) return null;
  const vehicles = options.filter((vehicle) => vehicle.canEdit);
  if (vehicles.length === 0) return null;

  return (
    <FuelQuickAdd
      vehicles={vehicles}
      defaultVehicleId={primaryVehicle?.id}
    />
  );
}
