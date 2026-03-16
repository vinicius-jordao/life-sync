import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ContextMenu, type ContextMenuOption, useContextMenu } from "@/components/ui/ContextMenu";
import { Input } from "@/components/ui/Input";
import { Dropdown } from "@/components/ui/Dropdown";
import { Switch } from "@/components/ui/Switch";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { useAuth } from "@/hooks/use-auth";
import { hashAccountId } from "@/features/finances/utils";
import { cn } from "@/lib/utils";
import {
  createCoreRecord,
  getLatestCoreRecord,
  updateCoreRecord,
} from "@/lib/core-client";
import styles from "./index.module.css";

type FuelType = "Gasolina" | "Etanol" | "Diesel" | "Flex";
type OdometerSourceType = "manual" | "fuel" | "maintenance";
type VehicleModal = "car" | "fuel" | "maintenance" | "odometer" | "preventive" | "tank-adjustment" | null;

type CarProfile = {
  name: string;
  model: string;
  plate: string;
  fuelType: FuelType;
  tankCapacityLiters: number;
  tankLevelPercent: number;
  reserveLiters: number;
};

type OdometerLog = {
  id: string;
  date: string;
  odometerKm: number;
  note?: string;
  sourceType?: OdometerSourceType;
  sourceId?: string;
};

type FuelLog = {
  id: string;
  date: string;
  odometerKm: number;
  liters: number;
  totalCost: number;
  fuelType: FuelType;
  fullTank: boolean;
  station?: string;
  note?: string;
};

type MaintenanceLog = {
  id: string;
  date: string;
  odometerKm: number;
  service: string;
  cost: number;
  workshop?: string;
  nextDueKm?: number;
  nextDueDate?: string;
  note?: string;
  sourcePreventiveId?: string;
};

type PreventiveItem = {
  id: string;
  name: string;
  intervalKm: number;
  intervalMonths: number;
  lastDoneKm: number;
  lastDoneDate: string;
  estimatedCost?: number;
  note?: string;
};

type TankAdjustmentLog = {
  id: string;
  date: string;
  odometerKm: number;
  estimatedPercent: number;
  actualPercent: number;
  errorPercent: number;
  note?: string;
};

type VehicleRecord = {
  id: string;
  car: CarProfile;
  odometerHistory: OdometerLog[];
  fuelHistory: FuelLog[];
  maintenanceHistory: MaintenanceLog[];
  preventivePlan: PreventiveItem[];
  tankAdjustmentHistory: TankAdjustmentLog[];
  createdAt: string;
  updatedAt: string;
};

type VehiclesState = {
  schemaVersion: 2;
  activeVehicleId: string;
  vehicles: VehicleRecord[];
  createdAt: string;
  updatedAt: string;
};

type PreventiveRow = PreventiveItem & {
  nextDueKm: number;
  nextDueDate: string;
  status: "Atrasado" | "Atencao" | "Em dia";
  kmRemaining: number;
  daysRemaining: number;
};

type TankPredictionConfidence = "Learning" | "Stabilizing" | "Reliable";

type TankPredictionSummary = {
  tankLevelPercent: number;
  currentLiters: number;
  averageConsumptionKmL: number;
  fullRangeKm: number;
  currentRangeKm: number;
  fullTankCount: number;
  adjustmentCount: number;
  meanAbsoluteErrorPercent: number;
  confidence: TankPredictionConfidence;
  confidenceProgressPercent: number;
  remainingAdjustments: number;
  remainingFullTankEntries: number;
};

type VehicleCardContextPayload = {
  vehicleId: string;
};

const LEGACY_STORAGE_KEY = "lifehub-vehicles-v1";
const LOCAL_STORAGE_KEY_PREFIX = "lifehub-vehicles-local-v2:";
const CORE_KIND_PREFIX = "vehicles.state.v2:";
const fuelTypes: FuelType[] = ["Gasolina", "Etanol", "Diesel", "Flex"];
const TANK_RELIABILITY_MIN_ADJUSTMENTS = 12;
const TANK_RELIABILITY_MIN_FULL_TANK_ENTRIES = 4;
const TANK_RELIABILITY_MAX_MAE_PERCENT = 5;

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("en-US");
const decimal = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function uid(prefix: string) {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${random}`;
}

function localDateInput() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function nowIso() {
  return new Date().toISOString();
}

function sortByDateDesc<T extends { date?: string; lastDoneDate?: string }>(items: T[]) {
  return [...items].sort((a, b) => {
    const aDate = new Date(a.date ?? a.lastDoneDate ?? 0).getTime();
    const bDate = new Date(b.date ?? b.lastDoneDate ?? 0).getTime();
    return bDate - aDate;
  });
}

function clampPercent(value: number) {
  if (value < 0) return 0;
  if (value > 100) return 100;
  return value;
}

function applyFuelToTankLevel(params: {
  currentPercent: number;
  litersAdded: number;
  tankCapacityLiters: number;
  fullTank: boolean;
}) {
  if (params.fullTank) {
    return 100;
  }
  const deltaPercent = (params.litersAdded / params.tankCapacityLiters) * 100;
  return clampPercent(params.currentPercent + deltaPercent);
}

function removeFuelFromTankLevel(params: {
  currentPercent: number;
  litersRemoved: number;
  tankCapacityLiters: number;
  fullTank: boolean;
}) {
  const deltaPercent = (params.litersRemoved / params.tankCapacityLiters) * 100;
  if (params.fullTank) {
    return clampPercent(params.currentPercent - deltaPercent);
  }
  return clampPercent(params.currentPercent - deltaPercent);
}

function toOptionalText(value: string) {
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function formatDate(value?: string) {
  if (!value) return "-";
  const parsed = new Date(`${value}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("pt-BR");
}

function addMonths(dateString: string, months: number) {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setMonth(date.getMonth() + months);

  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function daysBetween(futureDate: string) {
  const now = new Date();
  const future = new Date(`${futureDate}T23:59:59`);
  const diff = future.getTime() - now.getTime();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

function odometerSourceLabel(sourceType?: OdometerSourceType) {
  if (sourceType === "fuel") return "Fuel";
  if (sourceType === "maintenance") return "Maintenance";
  return "Manual";
}

function fuelTypeLabel(fuelType: FuelType) {
  if (fuelType === "Gasolina") return "Gasoline";
  if (fuelType === "Etanol") return "Ethanol";
  if (fuelType === "Diesel") return "Diesel";
  return "Flex";
}

function preventiveStatusLabel(status: PreventiveRow["status"]) {
  if (status === "Atrasado") return "Overdue";
  if (status === "Atencao") return "Warning";
  return "On track";
}

function maintenanceFromPreventive(preventive: PreventiveItem, existingMaintenanceId?: string): MaintenanceLog {
  const autoNote = preventive.note
    ? `Auto-generated from preventive plan. ${preventive.note}`
    : "Auto-generated from preventive plan.";

  return {
    id: existingMaintenanceId ?? uid("maint"),
    date: preventive.lastDoneDate,
    odometerKm: preventive.lastDoneKm,
    service: preventive.name,
    cost: preventive.estimatedCost ?? 0,
    nextDueKm: preventive.lastDoneKm + preventive.intervalKm,
    nextDueDate: addMonths(preventive.lastDoneDate, preventive.intervalMonths),
    note: autoNote,
    sourcePreventiveId: preventive.id,
  };
}

function upsertLinkedOdometer(params: {
  history: OdometerLog[];
  sourceType: OdometerSourceType;
  sourceId: string;
  date: string;
  odometerKm: number;
  note: string;
}) {
  const currentLinked = params.history.find(
    (entry) => entry.sourceType === params.sourceType && entry.sourceId === params.sourceId,
  );

  const nextLinked: OdometerLog = {
    id: currentLinked?.id ?? uid("odometer"),
    date: params.date,
    odometerKm: params.odometerKm,
    note: params.note,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
  };

  if (currentLinked) {
    return sortByDateDesc(
      params.history.map((entry) => (entry.id === currentLinked.id ? nextLinked : entry)),
    );
  }

  return sortByDateDesc([nextLinked, ...params.history]);
}

function removeLinkedOdometer(params: {
  history: OdometerLog[];
  sourceType: OdometerSourceType;
  sourceId: string;
}) {
  return params.history.filter(
    (entry) => !(entry.sourceType === params.sourceType && entry.sourceId === params.sourceId),
  );
}

function parseDateValue(value?: string) {
  if (!value) return 0;
  const parsed = new Date(`${value}T12:00:00`).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareByKmThenDate(
  left: { odometerKm: number; date: string },
  right: { odometerKm: number; date: string },
) {
  if (left.odometerKm !== right.odometerKm) {
    return left.odometerKm - right.odometerKm;
  }
  return parseDateValue(left.date) - parseDateValue(right.date);
}

function vehicleCurrentKmValue(vehicle: VehicleRecord) {
  const odometerValues = vehicle.odometerHistory.map((entry) => entry.odometerKm);
  if (odometerValues.length > 0) {
    return Math.max(...odometerValues);
  }

  const fallbackValues = [
    ...vehicle.fuelHistory.map((entry) => entry.odometerKm),
    ...vehicle.maintenanceHistory.map((entry) => entry.odometerKm),
    ...vehicle.preventivePlan.map((entry) => entry.lastDoneKm),
    ...vehicle.tankAdjustmentHistory.map((entry) => entry.odometerKm),
  ];

  return fallbackValues.length > 0 ? Math.max(...fallbackValues) : 0;
}

function computeFuelEfficiency(vehicle: VehicleRecord) {
  const sortedFuel = [...vehicle.fuelHistory].sort(compareByKmThenDate);
  let deltaKm = 0;
  let litersReference = 0;
  let fullTankCount = 0;

  for (let index = 1; index < sortedFuel.length; index += 1) {
    const previous = sortedFuel[index - 1];
    const current = sortedFuel[index];
    if (!current.fullTank) continue;

    const delta = current.odometerKm - previous.odometerKm;
    if (delta <= 0) continue;

    deltaKm += delta;
    litersReference += current.liters;
    fullTankCount += 1;
  }

  const averageConsumptionKmL = litersReference > 0 ? deltaKm / litersReference : 0;
  return {
    averageConsumptionKmL,
    fullTankCount,
    deltaKm,
    litersReference,
  };
}

type TankAnchor = {
  kind: "adjustment" | "full-tank";
  percent: number;
  odometerKm: number;
  date: string;
  fuelId?: string;
};

function latestTankAnchor(vehicle: VehicleRecord): TankAnchor | null {
  const candidates: TankAnchor[] = [
    ...vehicle.tankAdjustmentHistory.map((entry) => ({
      kind: "adjustment" as const,
      percent: clampPercent(entry.actualPercent),
      odometerKm: entry.odometerKm,
      date: entry.date,
    })),
    ...vehicle.fuelHistory
      .filter((entry) => entry.fullTank)
      .map((entry) => ({
        kind: "full-tank" as const,
        percent: 100,
        odometerKm: entry.odometerKm,
        date: entry.date,
        fuelId: entry.id,
      })),
  ];

  if (candidates.length === 0) return null;

  return candidates.sort((left, right) => compareByKmThenDate(right, left))[0];
}

function predictTankPercentAtKm(vehicle: VehicleRecord, targetKm: number) {
  const safeTargetKm = Math.max(0, targetKm);
  const anchor = latestTankAnchor(vehicle);
  const { averageConsumptionKmL } = computeFuelEfficiency(vehicle);

  if (!anchor) {
    return clampPercent(vehicle.car.tankLevelPercent);
  }

  const kmPerPercent =
    averageConsumptionKmL > 0
      ? (averageConsumptionKmL * vehicle.car.tankCapacityLiters) / 100
      : 0;

  let level = clampPercent(anchor.percent);
  let cursorKm = anchor.odometerKm;

  let skippedAnchorFuel = false;
  const sortedFuel = [...vehicle.fuelHistory].sort(compareByKmThenDate);

  for (const entry of sortedFuel) {
    if (entry.odometerKm < anchor.odometerKm) continue;

    if (!skippedAnchorFuel && anchor.kind === "full-tank" && anchor.fuelId === entry.id) {
      skippedAnchorFuel = true;
      cursorKm = entry.odometerKm;
      continue;
    }

    const deltaKm = entry.odometerKm - cursorKm;
    if (deltaKm > 0 && kmPerPercent > 0) {
      level -= deltaKm / kmPerPercent;
    }

    level = applyFuelToTankLevel({
      currentPercent: level,
      litersAdded: entry.liters,
      tankCapacityLiters: vehicle.car.tankCapacityLiters,
      fullTank: entry.fullTank,
    });
    cursorKm = Math.max(cursorKm, entry.odometerKm);
  }

  const finalDeltaKm = safeTargetKm - cursorKm;
  if (finalDeltaKm > 0 && kmPerPercent > 0) {
    level -= finalDeltaKm / kmPerPercent;
  }

  return clampPercent(level);
}

function computeTankPredictionSummary(vehicle: VehicleRecord): TankPredictionSummary {
  const currentKm = vehicleCurrentKmValue(vehicle);
  const { averageConsumptionKmL, fullTankCount } = computeFuelEfficiency(vehicle);
  const tankLevelPercent = predictTankPercentAtKm(vehicle, currentKm);
  const currentLiters = (vehicle.car.tankCapacityLiters * tankLevelPercent) / 100;
  const fullRangeKm = averageConsumptionKmL * vehicle.car.tankCapacityLiters;
  const currentRangeKm = fullRangeKm * (tankLevelPercent / 100);

  const sortedAdjustments = [...vehicle.tankAdjustmentHistory].sort((left, right) =>
    parseDateValue(right.date) - parseDateValue(left.date),
  );
  const adjustmentCount = sortedAdjustments.length;
  const recentErrors = sortedAdjustments.slice(0, 10).map((entry) => Math.abs(entry.errorPercent));
  const meanAbsoluteErrorPercent =
    recentErrors.length > 0
      ? recentErrors.reduce((sum, value) => sum + value, 0) / recentErrors.length
      : Number.POSITIVE_INFINITY;

  const reliable =
    adjustmentCount >= TANK_RELIABILITY_MIN_ADJUSTMENTS &&
    fullTankCount >= TANK_RELIABILITY_MIN_FULL_TANK_ENTRIES &&
    Number.isFinite(meanAbsoluteErrorPercent) &&
    meanAbsoluteErrorPercent <= TANK_RELIABILITY_MAX_MAE_PERCENT;

  const confidence: TankPredictionConfidence = reliable
    ? "Reliable"
    : adjustmentCount >= Math.ceil(TANK_RELIABILITY_MIN_ADJUSTMENTS / 2) ||
        fullTankCount >= Math.ceil(TANK_RELIABILITY_MIN_FULL_TANK_ENTRIES / 2)
      ? "Stabilizing"
      : "Learning";

  const adjustmentProgress = Math.min(adjustmentCount / TANK_RELIABILITY_MIN_ADJUSTMENTS, 1);
  const fullTankProgress = Math.min(fullTankCount / TANK_RELIABILITY_MIN_FULL_TANK_ENTRIES, 1);
  const maeProgress =
    Number.isFinite(meanAbsoluteErrorPercent)
      ? Math.min(TANK_RELIABILITY_MAX_MAE_PERCENT / Math.max(meanAbsoluteErrorPercent, 0.0001), 1)
      : 0;
  const confidenceProgressPercent = Math.round(Math.min(adjustmentProgress, fullTankProgress, maeProgress) * 100);

  return {
    tankLevelPercent,
    currentLiters,
    averageConsumptionKmL,
    fullRangeKm,
    currentRangeKm,
    fullTankCount,
    adjustmentCount,
    meanAbsoluteErrorPercent,
    confidence,
    confidenceProgressPercent,
    remainingAdjustments: Math.max(TANK_RELIABILITY_MIN_ADJUSTMENTS - adjustmentCount, 0),
    remainingFullTankEntries: Math.max(TANK_RELIABILITY_MIN_FULL_TANK_ENTRIES - fullTankCount, 0),
  };
}

function confidenceTone(confidence: TankPredictionConfidence): "success" | "warning" | "info" {
  if (confidence === "Reliable") return "success";
  if (confidence === "Stabilizing") return "warning";
  return "info";
}

function defaultCarProfile(): CarProfile {
  return {
    name: "BMW",
    model: "BMW 318ti",
    plate: "APM0318",
    fuelType: "Gasolina",
    tankCapacityLiters: 52,
    tankLevelPercent: 25,
    reserveLiters: 8,
  };
}

function defaultVehicleRecord(): VehicleRecord {
  const created = nowIso();
  return {
    id: uid("vehicle"),
    car: defaultCarProfile(),
    odometerHistory: [],
    fuelHistory: [],
    maintenanceHistory: [],
    tankAdjustmentHistory: [],
    preventivePlan: [
      {
        id: uid("preventive"),
        name: "Oil change",
        intervalKm: 5000,
        intervalMonths: 6,
        lastDoneKm: 200000,
        lastDoneDate: "2026-02-20",
        estimatedCost: 500,
      },
    ],
    createdAt: created,
    updatedAt: created,
  };
}

function defaultData(): VehiclesState {
  const created = nowIso();
  const vehicle = defaultVehicleRecord();
  return {
    schemaVersion: 2,
    activeVehicleId: vehicle.id,
    vehicles: [vehicle],
    createdAt: created,
    updatedAt: created,
  };
}

function normalizeVehicleRecord(raw: unknown): VehicleRecord {
  const defaults = defaultVehicleRecord();
  if (!raw || typeof raw !== "object") return defaults;
  const parsed = raw as Partial<VehicleRecord>;
  const parsedCar = parsed.car as Partial<CarProfile> | undefined;

  const tankCapacityLiters =
    typeof parsedCar?.tankCapacityLiters === "number" &&
    Number.isFinite(parsedCar.tankCapacityLiters) &&
    parsedCar.tankCapacityLiters > 0
      ? parsedCar.tankCapacityLiters
      : defaults.car.tankCapacityLiters;
  const tankLevelPercent =
    typeof parsedCar?.tankLevelPercent === "number" && Number.isFinite(parsedCar.tankLevelPercent)
      ? clampPercent(parsedCar.tankLevelPercent)
      : defaults.car.tankLevelPercent;
  const reserveLitersRaw =
    typeof parsedCar?.reserveLiters === "number" && Number.isFinite(parsedCar.reserveLiters)
      ? parsedCar.reserveLiters
      : defaults.car.reserveLiters;
  const reserveLiters = Math.min(Math.max(reserveLitersRaw, 0), tankCapacityLiters);

  return {
    ...defaults,
    ...parsed,
    id: typeof parsed.id === "string" && parsed.id ? parsed.id : defaults.id,
    car: {
      ...defaults.car,
      ...(parsedCar ?? {}),
      fuelType:
        parsedCar?.fuelType && fuelTypes.includes(parsedCar.fuelType as FuelType)
          ? (parsedCar.fuelType as FuelType)
          : defaults.car.fuelType,
      tankCapacityLiters,
      tankLevelPercent,
      reserveLiters,
    },
    odometerHistory: Array.isArray(parsed.odometerHistory) ? parsed.odometerHistory : [],
    fuelHistory: Array.isArray(parsed.fuelHistory) ? parsed.fuelHistory : [],
    maintenanceHistory: Array.isArray(parsed.maintenanceHistory) ? parsed.maintenanceHistory : [],
    tankAdjustmentHistory: Array.isArray(parsed.tankAdjustmentHistory) ? parsed.tankAdjustmentHistory : [],
    preventivePlan: Array.isArray(parsed.preventivePlan) ? parsed.preventivePlan : defaults.preventivePlan,
    createdAt: typeof parsed.createdAt === "string" && parsed.createdAt ? parsed.createdAt : defaults.createdAt,
    updatedAt: typeof parsed.updatedAt === "string" && parsed.updatedAt ? parsed.updatedAt : defaults.updatedAt,
  };
}

function isRecordNotFound(error: string) {
  return error.includes("record-not-found");
}

function isCoreUnavailable(error: string) {
  return error.includes("core-unreachable") || error.includes("core-request-failed");
}

function vehicleKind(accountId: string) {
  return `${CORE_KIND_PREFIX}${accountId}`;
}

function localStorageKey(accountId: string) {
  return `${LOCAL_STORAGE_KEY_PREFIX}${accountId}`;
}

function normalizeVehiclesState(raw: unknown): VehiclesState {
  const defaults = defaultData();

  if (!raw || typeof raw !== "object") {
    return defaults;
  }

  if (Array.isArray((raw as { vehicles?: unknown[] }).vehicles)) {
    const value = raw as Partial<VehiclesState> & { vehicles: unknown[] };
    const vehicles = value.vehicles
      .map((item) => normalizeVehicleRecord(item))
      .filter((vehicle, index, list) => list.findIndex((other) => other.id === vehicle.id) === index);
    if (vehicles.length === 0) return defaults;
    const activeVehicleId =
      typeof value.activeVehicleId === "string" && vehicles.some((vehicle) => vehicle.id === value.activeVehicleId)
        ? value.activeVehicleId
        : vehicles[0].id;

    return {
      schemaVersion: 2,
      activeVehicleId,
      vehicles,
      createdAt: typeof value.createdAt === "string" && value.createdAt ? value.createdAt : vehicles[0].createdAt,
      updatedAt: typeof value.updatedAt === "string" && value.updatedAt ? value.updatedAt : nowIso(),
    };
  }

  const legacyVehicle = normalizeVehicleRecord(raw);
  return {
    schemaVersion: 2,
    activeVehicleId: legacyVehicle.id,
    vehicles: [legacyVehicle],
    createdAt: legacyVehicle.createdAt,
    updatedAt: legacyVehicle.updatedAt,
  };
}

function readLegacyVehiclesState() {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    return normalizeVehiclesState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function readLocalVehiclesState(accountId: string) {
  try {
    const raw = localStorage.getItem(localStorageKey(accountId));
    if (!raw) return null;
    return normalizeVehiclesState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalVehiclesState(accountId: string, value: VehiclesState) {
  localStorage.setItem(localStorageKey(accountId), JSON.stringify(value));
}

function parsePositiveNumber(value: string, field: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${field} must be greater than zero.`);
  }
  return parsed;
}

function parseNonNegativeNumber(value: string, field: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${field} cannot be negative.`);
  }
  return parsed;
}

function parsePercent(value: string, field: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    throw new Error(`${field} must be between 0 and 100.`);
  }
  return parsed;
}

function parseDraftPercent(value: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return clampPercent(parsed);
}

function parseDraftNumber(value: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return parsed;
}

export function VehiclesAddon() {
  const { userEmail } = useAuth();

  const [data, setData] = useState<VehiclesState>(() => defaultData());
  const [storageMode, setStorageMode] = useState<"core" | "local">("core");
  const [accountId, setAccountId] = useState("");
  const [recordId, setRecordId] = useState("");
  const [isHydrated, setIsHydrated] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<VehicleModal>(null);
  const [viewMode, setViewMode] = useState<"grid" | "details">("grid");

  const initialCar = defaultCarProfile();
  const [carForm, setCarForm] = useState({
    name: initialCar.name,
    model: initialCar.model,
    plate: initialCar.plate,
    fuelType: initialCar.fuelType,
    tankCapacityLiters: String(initialCar.tankCapacityLiters),
    tankLevelPercent: String(initialCar.tankLevelPercent),
    reserveLiters: String(initialCar.reserveLiters),
  });
  const [carEditVehicleId, setCarEditVehicleId] = useState<string | null>(null);

  const [fuelEditId, setFuelEditId] = useState<string | null>(null);
  const [fuelForm, setFuelForm] = useState({
    date: localDateInput(),
    odometerKm: "",
    liters: "",
    totalCost: "",
    fuelType: "Gasolina" as FuelType,
    fullTank: false,
    station: "",
    note: "",
  });

  const [maintenanceEditId, setMaintenanceEditId] = useState<string | null>(null);
  const [maintenanceForm, setMaintenanceForm] = useState({
    date: localDateInput(),
    odometerKm: "",
    service: "",
    cost: "",
    workshop: "",
    nextDueKm: "",
    nextDueDate: "",
    note: "",
  });

  const [odometerEditId, setOdometerEditId] = useState<string | null>(null);
  const [odometerForm, setOdometerForm] = useState({
    date: localDateInput(),
    odometerKm: "",
    note: "",
  });

  const [preventiveEditId, setPreventiveEditId] = useState<string | null>(null);
  const [preventiveForm, setPreventiveForm] = useState({
    name: "",
    intervalKm: "",
    intervalMonths: "",
    lastDoneKm: "",
    lastDoneDate: localDateInput(),
    estimatedCost: "",
    note: "",
  });

  const [tankAdjustmentForm, setTankAdjustmentForm] = useState({
    date: localDateInput(),
    odometerKm: "",
    actualPercent: "",
    note: "",
  });
  const [inlineTankCalibrationPercent, setInlineTankCalibrationPercent] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!userEmail) {
        if (cancelled) return;
        setData(defaultData());
        setStorageMode("core");
        setAccountId("");
        setRecordId("");
        setIsHydrated(true);
        return;
      }

      setIsHydrated(false);

      try {
        const resolvedAccountId = await hashAccountId(userEmail);
        const kind = vehicleKind(resolvedAccountId);
        const latest = await getLatestCoreRecord<VehiclesState>(kind);

        if (latest.ok) {
          if (cancelled) return;
          setData(normalizeVehiclesState(latest.data.record.payload));
          setStorageMode("core");
          setAccountId(resolvedAccountId);
          setRecordId(latest.data.record.id);
          setError(null);
          setIsHydrated(true);
          return;
        }

        if (!isRecordNotFound(latest.error)) {
          throw new Error(latest.error);
        }

        const seededState =
          readLocalVehiclesState(resolvedAccountId) ??
          readLegacyVehiclesState() ??
          defaultData();

        const created = await createCoreRecord<VehiclesState>({
          kind,
          payload: seededState,
        });
        if (!created.ok) {
          throw new Error(created.error);
        }

        if (cancelled) return;
        setData(normalizeVehiclesState(created.data.record.payload));
        setStorageMode("core");
        setAccountId(resolvedAccountId);
        setRecordId(created.data.record.id);
        setError(null);
        setIsHydrated(true);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        const resolvedAccountId = await hashAccountId(userEmail).catch(() => "anon");
        const fallbackState =
          readLocalVehiclesState(resolvedAccountId) ??
          readLegacyVehiclesState() ??
          defaultData();

        if (cancelled) return;
        setData(fallbackState);
        setStorageMode("local");
        setAccountId(resolvedAccountId);
        setRecordId("");
        setError(null);
        setIsHydrated(true);
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [userEmail]);

  useEffect(() => {
    if (!isHydrated || !accountId) return;

    if (storageMode === "local") {
      writeLocalVehiclesState(accountId, data);
      return;
    }

    let cancelled = false;

    async function persist() {
      const kind = vehicleKind(accountId);

      if (recordId) {
        const updated = await updateCoreRecord<VehiclesState>({
          id: recordId,
          kind,
          payload: data,
        });
        if (updated.ok) {
          if (cancelled) return;
          if (updated.data.record.id !== recordId) {
            setRecordId(updated.data.record.id);
          }
          return;
        }
        if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
          return;
        }
      }

      const created = await createCoreRecord<VehiclesState>({
        kind,
        payload: data,
      });
      if (created.ok) {
        if (cancelled) return;
        setRecordId(created.data.record.id);
        return;
      }

      if (isCoreUnavailable(created.error)) {
        if (cancelled) return;
        writeLocalVehiclesState(accountId, data);
        setStorageMode("local");
        setRecordId("");
      }
    }

    void persist();

    return () => {
      cancelled = true;
    };
  }, [isHydrated, storageMode, accountId, recordId, data]);

  const activeVehicle = useMemo(
    () => data.vehicles.find((vehicle) => vehicle.id === data.activeVehicleId) ?? data.vehicles[0] ?? null,
    [data],
  );

  const vehicleSummaries = useMemo(() => {
    return [...data.vehicles]
      .map((vehicle) => {
        const currentKmValue = vehicleCurrentKmValue(vehicle);
        const tankSummary = computeTankPredictionSummary(vehicle);

        let overdueCount = 0;
        let warningCount = 0;

        for (const preventive of vehicle.preventivePlan) {
          const nextDueKm = preventive.lastDoneKm + preventive.intervalKm;
          const nextDueDate = addMonths(preventive.lastDoneDate, preventive.intervalMonths);
          const kmRemaining = nextDueKm - currentKmValue;
          const daysRemaining = daysBetween(nextDueDate);

          if (kmRemaining <= 0 || daysRemaining <= 0) {
            overdueCount += 1;
          } else if (kmRemaining <= 500 || daysRemaining <= 30) {
            warningCount += 1;
          }
        }

        return {
          id: vehicle.id,
          name: vehicle.car.name,
          model: vehicle.car.model,
          plate: vehicle.car.plate,
          fuelType: vehicle.car.fuelType,
          tankCapacityLiters: vehicle.car.tankCapacityLiters,
          tankLevelPercent: tankSummary.tankLevelPercent,
          reserveLiters: vehicle.car.reserveLiters,
          currentKm: currentKmValue,
          fuelEntries: vehicle.fuelHistory.length,
          maintenanceEntries: vehicle.maintenanceHistory.length,
          overdueCount,
          warningCount,
          updatedAt: vehicle.updatedAt,
          isActive: vehicle.id === data.activeVehicleId,
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [data.vehicles, data.activeVehicleId]);

  const {
    state: vehicleCardMenuState,
    openContextMenu: openVehicleCardMenu,
    closeContextMenu: closeVehicleCardMenu,
  } = useContextMenu<VehicleCardContextPayload>();

  const handleOpenVehicleCardMenu = (event: ReactMouseEvent, vehicleId: string) => {
    const vehicle = data.vehicles.find((item) => item.id === vehicleId);
    if (!vehicle) return;

    const options: ContextMenuOption[] = [
      { value: "open-details", label: "Open details" },
      ...(vehicle.id !== data.activeVehicleId ? [{ value: "set-active", label: "Set as active" }] : []),
      { value: "edit", label: "Edit vehicle" },
      { value: "delete", label: "Delete vehicle", destructive: true, disabled: data.vehicles.length <= 1 },
    ];

    openVehicleCardMenu(event, options, { vehicleId });
  };

  const handleVehicleCardContextAction = (action: string, payload: VehicleCardContextPayload) => {
    if (action === "open-details") {
      openVehicleDetails(payload.vehicleId);
      return;
    }

    if (action === "set-active") {
      switchActiveVehicle(payload.vehicleId);
      return;
    }

    if (action === "edit") {
      if (payload.vehicleId !== data.activeVehicleId) {
        switchActiveVehicle(payload.vehicleId);
      }
      openCarModalForVehicle(payload.vehicleId);
      return;
    }

    if (action === "delete") {
      deleteVehicleById(payload.vehicleId);
    }
  };

  const updateData = (updater: (prev: VehicleRecord) => VehicleRecord) => {
    setData((prev) => {
      const activeIndex = prev.vehicles.findIndex((vehicle) => vehicle.id === prev.activeVehicleId);
      if (activeIndex < 0) return prev;
      const current = prev.vehicles[activeIndex];
      const nextVehicle = updater(current);
      const updatedVehicle: VehicleRecord = {
        ...nextVehicle,
        id: current.id,
        createdAt: current.createdAt,
        updatedAt: nowIso(),
      };
      const nextVehicles = [...prev.vehicles];
      nextVehicles[activeIndex] = updatedVehicle;
      return {
        ...prev,
        vehicles: nextVehicles,
        updatedAt: nowIso(),
      };
    });
  };

  const currentKm = useMemo(() => {
    if (!activeVehicle) return 0;
    return vehicleCurrentKmValue(activeVehicle);
  }, [activeVehicle]);

  const activeTankSummary = useMemo<TankPredictionSummary>(() => {
    if (!activeVehicle) {
      return {
        tankLevelPercent: 0,
        currentLiters: 0,
        averageConsumptionKmL: 0,
        fullRangeKm: 0,
        currentRangeKm: 0,
        fullTankCount: 0,
        adjustmentCount: 0,
        meanAbsoluteErrorPercent: Number.POSITIVE_INFINITY,
        confidence: "Learning",
        confidenceProgressPercent: 0,
        remainingAdjustments: TANK_RELIABILITY_MIN_ADJUSTMENTS,
        remainingFullTankEntries: TANK_RELIABILITY_MIN_FULL_TANK_ENTRIES,
      };
    }
    return computeTankPredictionSummary(activeVehicle);
  }, [activeVehicle]);

  useEffect(() => {
    setInlineTankCalibrationPercent(activeTankSummary.tankLevelPercent);
  }, [activeVehicle?.id, activeTankSummary.tankLevelPercent]);

  const hasInlineTankCalibrationChange =
    Math.abs(inlineTankCalibrationPercent - activeTankSummary.tankLevelPercent) >= 0.1;

  const metrics = useMemo(() => {
    if (!activeVehicle) {
      return {
        kmTotalRodado: 0,
        gastoTotalCombustivel: 0,
        gastoTotalManutencao: 0,
        consumoMedioKmL: 0,
        custoPorKm: 0,
        autonomiaEstimada: 0,
        autonomiaAtual: 0,
        deltaKmConsumo: 0,
      };
    }
    const kmValues = [
      ...activeVehicle.odometerHistory.map((entry) => entry.odometerKm),
      ...activeVehicle.fuelHistory.map((entry) => entry.odometerKm),
    ];

    const kmMin = kmValues.length > 0 ? Math.min(...kmValues) : 0;
    const kmMax = kmValues.length > 0 ? Math.max(...kmValues) : 0;

    const gastoTotalCombustivel = activeVehicle.fuelHistory.reduce((acc, entry) => acc + entry.totalCost, 0);
    const gastoTotalManutencao = activeVehicle.maintenanceHistory.reduce((acc, entry) => acc + entry.cost, 0);

    const { averageConsumptionKmL: consumoMedioKmL, deltaKm: deltaKmConsumo } = computeFuelEfficiency(activeVehicle);
    const custoPorKm = deltaKmConsumo > 0 ? gastoTotalCombustivel / deltaKmConsumo : 0;
    const autonomiaEstimada = consumoMedioKmL * activeVehicle.car.tankCapacityLiters;
    const autonomiaAtual = autonomiaEstimada * (activeTankSummary.tankLevelPercent / 100);

    return {
      kmTotalRodado: kmValues.length > 1 ? kmMax - kmMin : 0,
      gastoTotalCombustivel,
      gastoTotalManutencao,
      consumoMedioKmL,
      custoPorKm,
      autonomiaEstimada,
      autonomiaAtual,
      deltaKmConsumo,
    };
  }, [activeVehicle, activeTankSummary.tankLevelPercent]);

  const preventiveRows = useMemo<PreventiveRow[]>(() => {
    const severity = {
      Atrasado: 0,
      Atencao: 1,
      "Em dia": 2,
    } as const;

    return [...(activeVehicle?.preventivePlan ?? [])]
      .map((item) => {
        const nextDueKm = item.lastDoneKm + item.intervalKm;
        const nextDueDate = addMonths(item.lastDoneDate, item.intervalMonths);
        const kmRemaining = nextDueKm - currentKm;
        const daysRemaining = daysBetween(nextDueDate);

        let status: PreventiveRow["status"] = "Em dia";
        if (kmRemaining <= 0 || daysRemaining <= 0) {
          status = "Atrasado";
        } else if (kmRemaining <= 500 || daysRemaining <= 30) {
          status = "Atencao";
        }

        return {
          ...item,
          nextDueKm,
          nextDueDate,
          kmRemaining,
          daysRemaining,
          status,
        };
      })
      .sort((a, b) => {
        const severityDiff = severity[a.status] - severity[b.status];
        if (severityDiff !== 0) return severityDiff;
        return a.kmRemaining - b.kmRemaining;
      });
  }, [activeVehicle?.preventivePlan, currentKm]);

  const openCarModalForVehicle = (vehicleId: string) => {
    const targetVehicle = data.vehicles.find((vehicle) => vehicle.id === vehicleId);
    if (!targetVehicle) return;
    setCarForm({
      name: targetVehicle.car.name,
      model: targetVehicle.car.model,
      plate: targetVehicle.car.plate,
      fuelType: targetVehicle.car.fuelType,
      tankCapacityLiters: String(targetVehicle.car.tankCapacityLiters),
      tankLevelPercent: String(targetVehicle.car.tankLevelPercent),
      reserveLiters: String(targetVehicle.car.reserveLiters),
    });
    setCarEditVehicleId(targetVehicle.id);
    setActiveModal("car");
  };

  const openCarModal = () => {
    if (!activeVehicle) return;
    openCarModalForVehicle(activeVehicle.id);
  };

  const openVehicleCreate = () => {
    const defaults = defaultCarProfile();
    setCarForm({
      name: "",
      model: "",
      plate: "",
      fuelType: defaults.fuelType,
      tankCapacityLiters: String(defaults.tankCapacityLiters),
      tankLevelPercent: String(defaults.tankLevelPercent),
      reserveLiters: String(defaults.reserveLiters),
    });
    setCarEditVehicleId(null);
    setActiveModal("car");
  };

  const switchActiveVehicle = (vehicleId: string) => {
    if (vehicleId === data.activeVehicleId) return;
    setData((prev) => {
      if (!prev.vehicles.some((vehicle) => vehicle.id === vehicleId)) return prev;
      return {
        ...prev,
        activeVehicleId: vehicleId,
        updatedAt: nowIso(),
      };
    });
    setError(null);
    setActiveModal(null);
    setFuelEditId(null);
    setMaintenanceEditId(null);
    setOdometerEditId(null);
    setPreventiveEditId(null);
  };

  const openVehicleDetails = (vehicleId: string) => {
    if (vehicleId !== data.activeVehicleId) {
      switchActiveVehicle(vehicleId);
    }
    setViewMode("details");
  };

  const deleteVehicleById = (vehicleId: string) => {
    if (data.vehicles.length <= 1) {
      setError("At least one vehicle must remain.");
      return;
    }

    setData((prev) => {
      const remaining = prev.vehicles.filter((vehicle) => vehicle.id !== vehicleId);
      const nextActiveId = remaining[0]?.id ?? "";
      if (!nextActiveId) return prev;
      return {
        ...prev,
        vehicles: remaining,
        activeVehicleId: prev.activeVehicleId === vehicleId ? nextActiveId : prev.activeVehicleId,
        updatedAt: nowIso(),
      };
    });
    setError(null);
    setActiveModal(null);
    setFuelEditId(null);
    setMaintenanceEditId(null);
    setOdometerEditId(null);
    setPreventiveEditId(null);
  };

  const deleteActiveVehicle = () => {
    deleteVehicleById(data.activeVehicleId);
  };

  const openFuelCreate = () => {
    setFuelEditId(null);
    setFuelForm({
      date: localDateInput(),
      odometerKm: "",
      liters: "",
      totalCost: "",
      fuelType: activeVehicle?.car.fuelType ?? "Gasolina",
      fullTank: false,
      station: "",
      note: "",
    });
    setActiveModal("fuel");
  };

  const openMaintenanceCreate = () => {
    setMaintenanceEditId(null);
    setMaintenanceForm({
      date: localDateInput(),
      odometerKm: "",
      service: "",
      cost: "",
      workshop: "",
      nextDueKm: "",
      nextDueDate: "",
      note: "",
    });
    setActiveModal("maintenance");
  };

  const openOdometerCreate = () => {
    setOdometerEditId(null);
    setOdometerForm({
      date: localDateInput(),
      odometerKm: "",
      note: "",
    });
    setActiveModal("odometer");
  };

  const openPreventiveCreate = () => {
    setPreventiveEditId(null);
    setPreventiveForm({
      name: "",
      intervalKm: "",
      intervalMonths: "",
      lastDoneKm: "",
      lastDoneDate: localDateInput(),
      estimatedCost: "",
      note: "",
    });
    setActiveModal("preventive");
  };

  const openTankAdjustmentCreate = () => {
    if (!activeVehicle) return;
    const defaultKm = vehicleCurrentKmValue(activeVehicle);
    const estimated = predictTankPercentAtKm(activeVehicle, defaultKm);
    setTankAdjustmentForm({
      date: localDateInput(),
      odometerKm: String(defaultKm),
      actualPercent: decimal.format(estimated),
      note: "",
    });
    setActiveModal("tank-adjustment");
  };

  const saveCar = () => {
    try {
      const tankCapacityLiters = parsePositiveNumber(carForm.tankCapacityLiters, "Tank capacity");
      const tankLevelPercent = parsePercent(carForm.tankLevelPercent, "Tank level");
      const reserveLiters = parseNonNegativeNumber(carForm.reserveLiters, "Reserve size");
      if (!carForm.name.trim() || !carForm.model.trim() || !carForm.plate.trim()) {
        throw new Error("Fill in name, model, and plate.");
      }
      if (reserveLiters > tankCapacityLiters) {
        throw new Error("Reserve size cannot exceed tank capacity.");
      }

      const payload: CarProfile = {
        name: carForm.name.trim(),
        model: carForm.model.trim(),
        plate: carForm.plate.trim(),
        fuelType: carForm.fuelType,
        tankCapacityLiters,
        tankLevelPercent,
        reserveLiters,
      };

      if (carEditVehicleId) {
        setData((prev) => {
          const index = prev.vehicles.findIndex((vehicle) => vehicle.id === carEditVehicleId);
          if (index < 0) return prev;
          const current = prev.vehicles[index];
          const currentKmValue = vehicleCurrentKmValue(current);
          const shouldRegisterTankAdjustment = Math.abs(current.car.tankLevelPercent - payload.tankLevelPercent) >= 0.1;
          const estimatedPercentAtCurrentKm = predictTankPercentAtKm(current, currentKmValue);

          const nextTankAdjustments = shouldRegisterTankAdjustment
            ? sortByDateDesc([
                {
                  id: uid("tank-adjustment"),
                  date: localDateInput(),
                  odometerKm: currentKmValue,
                  estimatedPercent: estimatedPercentAtCurrentKm,
                  actualPercent: payload.tankLevelPercent,
                  errorPercent: payload.tankLevelPercent - estimatedPercentAtCurrentKm,
                  note: "Manual calibration from car settings.",
                },
                ...current.tankAdjustmentHistory,
              ])
            : current.tankAdjustmentHistory;

          const nextVehicle: VehicleRecord = {
            ...current,
            car: payload,
            tankAdjustmentHistory: nextTankAdjustments,
            updatedAt: nowIso(),
          };
          const nextVehicles = [...prev.vehicles];
          nextVehicles[index] = nextVehicle;
          return {
            ...prev,
            vehicles: nextVehicles,
            activeVehicleId: carEditVehicleId,
            updatedAt: nowIso(),
          };
        });
      } else {
        const created = nowIso();
        const nextVehicle: VehicleRecord = {
          id: uid("vehicle"),
          car: payload,
          odometerHistory: [],
          fuelHistory: [],
          maintenanceHistory: [],
          tankAdjustmentHistory: [],
          preventivePlan: [],
          createdAt: created,
          updatedAt: created,
        };
        setData((prev) => ({
          ...prev,
          vehicles: [...prev.vehicles, nextVehicle],
          activeVehicleId: nextVehicle.id,
          updatedAt: nowIso(),
        }));
      }

      setActiveModal(null);
      setCarEditVehicleId(null);
      setViewMode("details");
      setError(null);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error saving car.");
      return false;
    }
  };

  const submitFuel = () => {
    try {
      const payload = {
        date: fuelForm.date,
        odometerKm: parsePositiveNumber(fuelForm.odometerKm, "Odometer km"),
        liters: parsePositiveNumber(fuelForm.liters, "Liters"),
        totalCost: parseNonNegativeNumber(fuelForm.totalCost, "Cost"),
        fuelType: fuelForm.fuelType,
        fullTank: fuelForm.fullTank,
        station: toOptionalText(fuelForm.station),
        note: toOptionalText(fuelForm.note),
      };

      updateData((prev) => {
        if (!fuelEditId) {
          const entry: FuelLog = { id: uid("fuel"), ...payload };
          const nextTankLevelPercent = applyFuelToTankLevel({
            currentPercent: prev.car.tankLevelPercent,
            litersAdded: entry.liters,
            tankCapacityLiters: prev.car.tankCapacityLiters,
            fullTank: entry.fullTank,
          });

          const nextOdometerHistory = upsertLinkedOdometer({
            history: prev.odometerHistory,
            sourceType: "fuel",
            sourceId: entry.id,
            date: entry.date,
            odometerKm: entry.odometerKm,
            note: "Auto-generated from fuel entry.",
          });

          return {
            ...prev,
            car: {
              ...prev.car,
              tankLevelPercent: nextTankLevelPercent,
            },
            odometerHistory: nextOdometerHistory,
            fuelHistory: sortByDateDesc([entry, ...prev.fuelHistory]),
          };
        }

        const found = prev.fuelHistory.find((entry) => entry.id === fuelEditId);
        if (!found) {
          throw new Error("Fuel entry not found.");
        }

        const nextEntry: FuelLog = { id: found.id, ...payload };

        const levelWithoutOld = removeFuelFromTankLevel({
          currentPercent: prev.car.tankLevelPercent,
          litersRemoved: found.liters,
          tankCapacityLiters: prev.car.tankCapacityLiters,
          fullTank: found.fullTank,
        });

        const nextTankLevelPercent = applyFuelToTankLevel({
          currentPercent: levelWithoutOld,
          litersAdded: nextEntry.liters,
          tankCapacityLiters: prev.car.tankCapacityLiters,
          fullTank: nextEntry.fullTank,
        });

        const nextOdometerHistory = upsertLinkedOdometer({
          history: prev.odometerHistory,
          sourceType: "fuel",
          sourceId: fuelEditId,
          date: nextEntry.date,
          odometerKm: nextEntry.odometerKm,
          note: "Auto-generated from fuel entry.",
        });

        return {
          ...prev,
          car: {
            ...prev.car,
            tankLevelPercent: nextTankLevelPercent,
          },
          odometerHistory: nextOdometerHistory,
          fuelHistory: sortByDateDesc(
            prev.fuelHistory.map((entry) => (entry.id === fuelEditId ? nextEntry : entry)),
          ),
        };
      });

      setFuelEditId(null);
      setFuelForm({
        date: localDateInput(),
        odometerKm: "",
        liters: "",
        totalCost: "",
        fuelType: "Gasolina",
        fullTank: false,
        station: "",
        note: "",
      });
      setActiveModal(null);
      setError(null);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error saving fuel entry.");
      return false;
    }
  };

  const editFuel = (item: FuelLog) => {
    setFuelEditId(item.id);
    setFuelForm({
      date: item.date,
      odometerKm: String(item.odometerKm),
      liters: String(item.liters),
      totalCost: String(item.totalCost),
      fuelType: item.fuelType,
      fullTank: item.fullTank,
      station: item.station ?? "",
      note: item.note ?? "",
    });
    setActiveModal("fuel");
  };

  const deleteFuel = (id: string) => {
    try {
      updateData((prev) => {
        const found = prev.fuelHistory.find((entry) => entry.id === id);
        if (!found) {
          throw new Error("Fuel entry not found.");
        }

        const nextTankLevelPercent = removeFuelFromTankLevel({
          currentPercent: prev.car.tankLevelPercent,
          litersRemoved: found.liters,
          tankCapacityLiters: prev.car.tankCapacityLiters,
          fullTank: found.fullTank,
        });

        return {
          ...prev,
          car: {
            ...prev.car,
            tankLevelPercent: nextTankLevelPercent,
          },
          odometerHistory: removeLinkedOdometer({
            history: prev.odometerHistory,
            sourceType: "fuel",
            sourceId: id,
          }),
          fuelHistory: prev.fuelHistory.filter((entry) => entry.id !== id),
        };
      });

      if (fuelEditId === id) {
        setFuelEditId(null);
      }
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error deleting fuel entry.");
    }
  };

  const submitMaintenance = () => {
    try {
      const payload: Omit<MaintenanceLog, "id"> = {
        date: maintenanceForm.date,
        odometerKm: parsePositiveNumber(maintenanceForm.odometerKm, "Odometer km"),
        service: maintenanceForm.service.trim(),
        cost: parseNonNegativeNumber(maintenanceForm.cost, "Cost"),
        workshop: toOptionalText(maintenanceForm.workshop),
        nextDueKm:
          maintenanceForm.nextDueKm.trim().length > 0
            ? parsePositiveNumber(maintenanceForm.nextDueKm, "Next km")
            : undefined,
        nextDueDate: toOptionalText(maintenanceForm.nextDueDate),
        note: toOptionalText(maintenanceForm.note),
      };

      if (!payload.service) {
        throw new Error("Service is required.");
      }

      updateData((prev) => {
        if (!maintenanceEditId) {
          const entry: MaintenanceLog = { id: uid("maintenance"), ...payload };
          return {
            ...prev,
            odometerHistory: upsertLinkedOdometer({
              history: prev.odometerHistory,
              sourceType: "maintenance",
              sourceId: entry.id,
              date: entry.date,
              odometerKm: entry.odometerKm,
              note: "Auto-generated from maintenance.",
            }),
            maintenanceHistory: sortByDateDesc([entry, ...prev.maintenanceHistory]),
          };
        }

        const found = prev.maintenanceHistory.find((entry) => entry.id === maintenanceEditId);
        if (!found) {
          throw new Error("Maintenance entry not found.");
        }

        const nextEntry: MaintenanceLog = {
          id: found.id,
          ...payload,
          sourcePreventiveId: found.sourcePreventiveId,
        };

        let nextPreventivePlan = prev.preventivePlan;
        if (nextEntry.sourcePreventiveId) {
          nextPreventivePlan = prev.preventivePlan.map((item) => {
            if (item.id !== nextEntry.sourcePreventiveId) return item;
            return {
              ...item,
              name: nextEntry.service,
              lastDoneKm: nextEntry.odometerKm,
              lastDoneDate: nextEntry.date,
              estimatedCost: nextEntry.cost,
            };
          });
        }

        return {
          ...prev,
          odometerHistory: upsertLinkedOdometer({
            history: prev.odometerHistory,
            sourceType: "maintenance",
            sourceId: maintenanceEditId,
            date: nextEntry.date,
            odometerKm: nextEntry.odometerKm,
            note: "Auto-generated from maintenance.",
          }),
          maintenanceHistory: sortByDateDesc(
            prev.maintenanceHistory.map((entry) =>
              entry.id === maintenanceEditId ? nextEntry : entry,
            ),
          ),
          preventivePlan: sortByDateDesc(nextPreventivePlan),
        };
      });

      setMaintenanceEditId(null);
      setMaintenanceForm({
        date: localDateInput(),
        odometerKm: "",
        service: "",
        cost: "",
        workshop: "",
        nextDueKm: "",
        nextDueDate: "",
        note: "",
      });
      setActiveModal(null);
      setError(null);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error saving maintenance.");
      return false;
    }
  };

  const editMaintenance = (item: MaintenanceLog) => {
    setMaintenanceEditId(item.id);
    setMaintenanceForm({
      date: item.date,
      odometerKm: String(item.odometerKm),
      service: item.service,
      cost: String(item.cost),
      workshop: item.workshop ?? "",
      nextDueKm: item.nextDueKm !== undefined ? String(item.nextDueKm) : "",
      nextDueDate: item.nextDueDate ?? "",
      note: item.note ?? "",
    });
    setActiveModal("maintenance");
  };

  const deleteMaintenance = (id: string) => {
    try {
      updateData((prev) => ({
        ...prev,
        odometerHistory: removeLinkedOdometer({
          history: prev.odometerHistory,
          sourceType: "maintenance",
          sourceId: id,
        }),
        maintenanceHistory: prev.maintenanceHistory.filter((entry) => entry.id !== id),
      }));

      if (maintenanceEditId === id) {
        setMaintenanceEditId(null);
      }
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error deleting maintenance.");
    }
  };

  const submitOdometer = () => {
    try {
      const payload = {
        date: odometerForm.date,
        odometerKm: parsePositiveNumber(odometerForm.odometerKm, "Odometer km"),
        note: toOptionalText(odometerForm.note),
      };

      updateData((prev) => {
        if (!odometerEditId) {
          const entry: OdometerLog = {
            id: uid("odometer"),
            ...payload,
            sourceType: "manual",
          };
          return {
            ...prev,
            odometerHistory: sortByDateDesc([entry, ...prev.odometerHistory]),
          };
        }

        const found = prev.odometerHistory.find((entry) => entry.id === odometerEditId);
        if (!found) {
          throw new Error("Odometer reading not found.");
        }
        if (found.sourceType && found.sourceType !== "manual") {
          throw new Error("Automatic reading must be changed from its source (fuel/maintenance).");
        }

        const nextHistory = prev.odometerHistory.map((entry) =>
          entry.id === odometerEditId
            ? {
                ...entry,
                ...payload,
              }
            : entry,
        );

        return {
          ...prev,
          odometerHistory: sortByDateDesc(nextHistory),
        };
      });

      setOdometerEditId(null);
      setOdometerForm({ date: localDateInput(), odometerKm: "", note: "" });
      setActiveModal(null);
      setError(null);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error saving odometer.");
      return false;
    }
  };

  const editOdometer = (item: OdometerLog) => {
    setOdometerEditId(item.id);
    setOdometerForm({
      date: item.date,
      odometerKm: String(item.odometerKm),
      note: item.note ?? "",
    });
    setActiveModal("odometer");
  };

  const deleteOdometer = (id: string) => {
    try {
      updateData((prev) => {
        const found = prev.odometerHistory.find((entry) => entry.id === id);
        if (!found) {
          throw new Error("Odometer reading not found.");
        }
        if (found.sourceType && found.sourceType !== "manual") {
          throw new Error("Automatic reading must be removed from its source (fuel/maintenance).");
        }

        return {
          ...prev,
          odometerHistory: prev.odometerHistory.filter((entry) => entry.id !== id),
        };
      });

      if (odometerEditId === id) {
        setOdometerEditId(null);
      }
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error deleting odometer.");
    }
  };

  const saveTankAdjustment = (payload: {
    date: string;
    odometerKm: number;
    actualPercent: number;
    note?: string;
  }) => {
    try {
      updateData((prev) => {
        const estimatedPercent = predictTankPercentAtKm(prev, payload.odometerKm);
        const entry: TankAdjustmentLog = {
          id: uid("tank-adjustment"),
          date: payload.date,
          odometerKm: payload.odometerKm,
          estimatedPercent,
          actualPercent: payload.actualPercent,
          errorPercent: payload.actualPercent - estimatedPercent,
          note: payload.note,
        };

        return {
          ...prev,
          car: {
            ...prev.car,
            tankLevelPercent: payload.actualPercent,
          },
          tankAdjustmentHistory: sortByDateDesc([entry, ...prev.tankAdjustmentHistory]),
        };
      });
      setError(null);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error saving tank adjustment.");
      return false;
    }
  };

  const submitTankAdjustment = () => {
    const didSave = saveTankAdjustment({
      date: tankAdjustmentForm.date,
      odometerKm: parseNonNegativeNumber(tankAdjustmentForm.odometerKm, "Odometer km"),
      actualPercent: parsePercent(tankAdjustmentForm.actualPercent, "Actual tank level"),
      note: toOptionalText(tankAdjustmentForm.note),
    });

    if (!didSave) return false;

    setTankAdjustmentForm({
      date: localDateInput(),
      odometerKm: "",
      actualPercent: "",
      note: "",
    });
    setActiveModal(null);
    return true;
  };

  const confirmInlineTankCalibration = () => {
    const didSave = saveTankAdjustment({
      date: localDateInput(),
      odometerKm: currentKm,
      actualPercent: clampPercent(inlineTankCalibrationPercent),
      note: "Manual calibration from fuel level bar.",
    });

    if (!didSave) return false;

    return true;
  };

  const deleteTankAdjustment = (id: string) => {
    try {
      updateData((prev) => ({
        ...prev,
        tankAdjustmentHistory: prev.tankAdjustmentHistory.filter((entry) => entry.id !== id),
      }));
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error deleting tank adjustment.");
    }
  };

  const submitPreventive = () => {
    try {
      const payload: Omit<PreventiveItem, "id"> = {
        name: preventiveForm.name.trim(),
        intervalKm: parsePositiveNumber(preventiveForm.intervalKm, "Interval km"),
        intervalMonths: parsePositiveNumber(preventiveForm.intervalMonths, "Interval months"),
        lastDoneKm: parsePositiveNumber(preventiveForm.lastDoneKm, "Last km"),
        lastDoneDate: preventiveForm.lastDoneDate,
        estimatedCost:
          preventiveForm.estimatedCost.trim().length > 0
            ? parseNonNegativeNumber(preventiveForm.estimatedCost, "Estimated cost")
            : undefined,
        note: toOptionalText(preventiveForm.note),
      };

      if (!payload.name) {
        throw new Error("Preventive item name is required.");
      }

      updateData((prev) => {
        if (!preventiveEditId) {
          const entry: PreventiveItem = { id: uid("preventive"), ...payload };
          const autoMaintenance = maintenanceFromPreventive(entry);

          return {
            ...prev,
            odometerHistory: upsertLinkedOdometer({
              history: prev.odometerHistory,
              sourceType: "maintenance",
              sourceId: autoMaintenance.id,
              date: autoMaintenance.date,
              odometerKm: autoMaintenance.odometerKm,
              note: "Auto-generated from maintenance.",
            }),
            maintenanceHistory: sortByDateDesc([autoMaintenance, ...prev.maintenanceHistory]),
            preventivePlan: sortByDateDesc([entry, ...prev.preventivePlan]),
          };
        }

        const found = prev.preventivePlan.find((entry) => entry.id === preventiveEditId);
        if (!found) {
          throw new Error("Preventive item not found.");
        }

        const nextEntry: PreventiveItem = {
          id: found.id,
          ...payload,
        };

        const linkedMaintenance = prev.maintenanceHistory.find(
          (entry) => entry.sourcePreventiveId === preventiveEditId,
        );
        const nextAutoMaintenance = maintenanceFromPreventive(nextEntry, linkedMaintenance?.id);

        const maintenanceWithoutLinked = prev.maintenanceHistory.filter(
          (entry) => entry.sourcePreventiveId !== preventiveEditId,
        );

        let nextOdometerHistory = prev.odometerHistory;
        if (linkedMaintenance && linkedMaintenance.id !== nextAutoMaintenance.id) {
          nextOdometerHistory = removeLinkedOdometer({
            history: nextOdometerHistory,
            sourceType: "maintenance",
            sourceId: linkedMaintenance.id,
          });
        }

        nextOdometerHistory = upsertLinkedOdometer({
          history: nextOdometerHistory,
          sourceType: "maintenance",
          sourceId: nextAutoMaintenance.id,
          date: nextAutoMaintenance.date,
          odometerKm: nextAutoMaintenance.odometerKm,
          note: "Auto-generated from maintenance.",
        });

        return {
          ...prev,
          odometerHistory: nextOdometerHistory,
          maintenanceHistory: sortByDateDesc([nextAutoMaintenance, ...maintenanceWithoutLinked]),
          preventivePlan: sortByDateDesc(
            prev.preventivePlan.map((entry) =>
              entry.id === preventiveEditId ? nextEntry : entry,
            ),
          ),
        };
      });

      setPreventiveEditId(null);
      setPreventiveForm({
        name: "",
        intervalKm: "",
        intervalMonths: "",
        lastDoneKm: "",
        lastDoneDate: localDateInput(),
        estimatedCost: "",
        note: "",
      });
      setActiveModal(null);
      setError(null);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error saving preventive plan.");
      return false;
    }
  };

  const editPreventive = (item: PreventiveItem) => {
    setPreventiveEditId(item.id);
    setPreventiveForm({
      name: item.name,
      intervalKm: String(item.intervalKm),
      intervalMonths: String(item.intervalMonths),
      lastDoneKm: String(item.lastDoneKm),
      lastDoneDate: item.lastDoneDate,
      estimatedCost: item.estimatedCost !== undefined ? String(item.estimatedCost) : "",
      note: item.note ?? "",
    });
    setActiveModal("preventive");
  };

  const deletePreventive = (id: string) => {
    try {
      updateData((prev) => {
        const removedMaintenanceIds = prev.maintenanceHistory
          .filter((entry) => entry.sourcePreventiveId === id)
          .map((entry) => entry.id);

        return {
          ...prev,
          odometerHistory: prev.odometerHistory.filter(
            (entry) =>
              !(
                entry.sourceType === "maintenance" &&
                entry.sourceId &&
                removedMaintenanceIds.includes(entry.sourceId)
              ),
          ),
          maintenanceHistory: prev.maintenanceHistory.filter(
            (entry) => entry.sourcePreventiveId !== id,
          ),
          preventivePlan: prev.preventivePlan.filter((entry) => entry.id !== id),
        };
      });

      if (preventiveEditId === id) {
        setPreventiveEditId(null);
      }
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error deleting preventive plan.");
    }
  };

  if (!isHydrated) {
    return (
      <div className={styles.c016}>
        <p className={styles.c017}>Loading vehicle data...</p>
      </div>
    );
  }

  return (
    <>
      <div className={styles.c018}>
        <section className={styles.c019}>
          <div className={styles.c020}>
            <h1 className={styles.c021}>Vehicles</h1>
            <p className={styles.c022}>
              Complete history of fuel, maintenance, odometer, and preventive plan.
            </p>
          </div>
          {viewMode === "grid" ? (
            <Button type="button" onClick={openVehicleCreate}>New vehicle</Button>
          ) : null}
        </section>

        {error && (
          <div className={styles.c023}>
            {error}
          </div>
        )}

        {viewMode === "grid" ? (
          <>
            <section className={cn("grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3", styles.c024)}>
              {vehicleSummaries.map((vehicle) => (
                <button
                  key={vehicle.id}
                  type="button"
                  className={cn(styles.c001, vehicle.isActive ? styles.c002 : styles.c003)}
                  onClick={() => openVehicleDetails(vehicle.id)}
                  onContextMenu={(event) => handleOpenVehicleCardMenu(event, vehicle.id)}
                >
                  <div className={styles.c025}>
                    <div>
                      <h3 className={styles.c026}>{vehicle.name}</h3>
                      <p className={styles.c017}>{vehicle.model} · {vehicle.plate}</p>
                    </div>
                    {vehicle.isActive && <Badge variant="secondary">Active</Badge>}
                  </div>

                  <div className={cn("grid grid-cols-2", styles.c027)}>
                    <InfoPill label="Current km" value={`${integer.format(vehicle.currentKm)} km`} />
                    <InfoPill label="Tank level" value={`${decimal.format(vehicle.tankLevelPercent)}%`} />
                    <InfoPill label="Fuel entries" value={integer.format(vehicle.fuelEntries)} />
                    <InfoPill label="Maintenance" value={integer.format(vehicle.maintenanceEntries)} />
                  </div>
                  <FuelLevelBar
                    tankCapacityLiters={vehicle.tankCapacityLiters}
                    tankLevelPercent={vehicle.tankLevelPercent}
                    reserveLiters={vehicle.reserveLiters}
                    compact
                  />

                  <div className={styles.c028}>
                    <Badge variant="secondary" className={vehicle.overdueCount > 0 ? styles.c029 : styles.c022}>
                      {integer.format(vehicle.overdueCount)} overdue
                    </Badge>
                    <Badge variant="secondary" className={vehicle.warningCount > 0 ? styles.c015 : styles.c022}>
                      {integer.format(vehicle.warningCount)} warning
                    </Badge>
                    <Badge variant="outline">{fuelTypeLabel(vehicle.fuelType)}</Badge>
                  </div>

                  <p className={styles.c030}>
                    Updated on {formatDate(vehicle.updatedAt.slice(0, 10))}
                  </p>
                </button>
              ))}
            </section>
          </>
        ) : (
          <>
            <section className={styles.c031}>
              <div className={styles.c019}>
                <div className={styles.c011}>
                  <Button type="button" variant="ghost" size="sm" className={styles.c032} onClick={() => setViewMode("grid")}>
                    Back to vehicles
                  </Button>
                  <h2 className={styles.c026}>Car details</h2>
                </div>
                <div className={styles.c028}>
                  <Button type="button" variant="outline" onClick={deleteActiveVehicle} disabled={data.vehicles.length <= 1}>
                    Delete vehicle
                  </Button>
                  <Button type="button" onClick={openCarModal}>Edit car</Button>
                </div>
              </div>

              <div className={cn("grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3", styles.c033)}>
                <InfoPill label="Name" value={activeVehicle?.car.name ?? "-"} />
                <InfoPill label="Model" value={activeVehicle?.car.model ?? "-"} />
                <InfoPill label="Plate" value={activeVehicle?.car.plate ?? "-"} />
                <InfoPill label="Fuel" value={activeVehicle ? fuelTypeLabel(activeVehicle.car.fuelType) : "-"} />
                <InfoPill label="Tank" value={activeVehicle ? `${decimal.format(activeVehicle.car.tankCapacityLiters)} L` : "-"} />
                <InfoPill label="Current level" value={`${decimal.format(activeTankSummary.tankLevelPercent)}%`} />
                <InfoPill
                  label="Reserve size"
                  value={
                    activeVehicle
                      ? `${decimal.format(activeVehicle.car.reserveLiters)} L (${decimal.format((activeVehicle.car.reserveLiters / activeVehicle.car.tankCapacityLiters) * 100)}%)`
                      : "-"
                  }
                />
              </div>
              <div className={styles.fuelBarSection}>
                <FuelLevelBar
                  tankCapacityLiters={activeVehicle?.car.tankCapacityLiters ?? 0}
                  tankLevelPercent={inlineTankCalibrationPercent}
                  reserveLiters={activeVehicle?.car.reserveLiters ?? 0}
                  interactive
                  onLevelChange={setInlineTankCalibrationPercent}
                />
                <div className={styles.fuelBarFooter}>
                  <p className={styles.fuelBarHelper}>
                    Drag the bar to match the current tank level. Confirm saves a calibration for today at {integer.format(currentKm)} km.
                  </p>
                  <div className={styles.fuelBarActions}>
                    {hasInlineTankCalibrationChange ? (
                      <Button type="button" variant="outline" size="sm" onClick={() => setInlineTankCalibrationPercent(activeTankSummary.tankLevelPercent)}>
                        Reset
                      </Button>
                    ) : null}
                    <Button type="button" size="sm" onClick={confirmInlineTankCalibration} disabled={!hasInlineTankCalibrationChange}>
                      Confirm calibration
                    </Button>
                  </div>
                </div>
              </div>
              <p className={styles.c030}>
                Updated on {formatDate(activeVehicle?.updatedAt?.slice(0, 10))} · Current odometer {integer.format(currentKm)} km
              </p>
            </section>

            <section className={cn("grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4", styles.c024)}>
              <MetricCard title="Total km driven" value={`${integer.format(metrics.kmTotalRodado)} km`} hint="Highest km - lowest km" tone="info" />
              <MetricCard title="Fuel spending" value={currency.format(metrics.gastoTotalCombustivel)} hint="Sum of fuel entries" tone="warning" />
              <MetricCard title="Average consumption" value={`${decimal.format(metrics.consumoMedioKmL)} km/L`} hint="Full tank entries" tone="success" />
              <MetricCard title="Current range" value={`${integer.format(metrics.autonomiaAtual)} km`} hint={`Full: ${integer.format(metrics.autonomiaEstimada)} km`} tone="info" />
              <MetricCard
                title="Current tank"
                value={`${decimal.format(activeTankSummary.tankLevelPercent)}%`}
                hint={`${decimal.format(activeTankSummary.currentLiters)} L`}
                tone="info"
              />
              <MetricCard title="Total maintenance" value={currency.format(metrics.gastoTotalManutencao)} hint="Sum of maintenance entries" tone="warning" />
              <MetricCard title="Cost per km" value={currency.format(metrics.custoPorKm)} hint={`Base: ${integer.format(metrics.deltaKmConsumo)} km`} tone="danger" />
              <MetricCard
                title="Default fuel"
                value={fuelTypeLabel(activeVehicle?.car.fuelType ?? "Gasolina")}
                hint={activeVehicle ? `${activeVehicle.car.model} · ${activeVehicle.car.plate}` : "-"}
                tone="success"
              />
            </section>

            <section className={cn("grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4", styles.c024)}>
              <MetricCard
                title="Prediction confidence"
                value={activeTankSummary.confidence}
                hint={`Progress ${integer.format(activeTankSummary.confidenceProgressPercent)}%`}
                tone={confidenceTone(activeTankSummary.confidence)}
              />
              <MetricCard
                title="Manual adjustments"
                value={`${integer.format(activeTankSummary.adjustmentCount)} / ${integer.format(TANK_RELIABILITY_MIN_ADJUSTMENTS)}`}
                hint={`${integer.format(activeTankSummary.remainingAdjustments)} left for reliable mode`}
                tone="info"
              />
              <MetricCard
                title="Full tank samples"
                value={`${integer.format(activeTankSummary.fullTankCount)} / ${integer.format(TANK_RELIABILITY_MIN_FULL_TANK_ENTRIES)}`}
                hint={`${integer.format(activeTankSummary.remainingFullTankEntries)} left for reliable mode`}
                tone="info"
              />
              <MetricCard
                title="Average calibration error"
                value={Number.isFinite(activeTankSummary.meanAbsoluteErrorPercent) ? `${decimal.format(activeTankSummary.meanAbsoluteErrorPercent)} p.p.` : "-"}
                hint={`Reliable target: <= ${decimal.format(TANK_RELIABILITY_MAX_MAE_PERCENT)} p.p.`}
                tone={Number.isFinite(activeTankSummary.meanAbsoluteErrorPercent) && activeTankSummary.meanAbsoluteErrorPercent <= TANK_RELIABILITY_MAX_MAE_PERCENT ? "success" : "warning"}
              />
            </section>

            <Panel
              title="Tank calibration history"
              subtitle="Manual % adjustments improve automatic tank prediction precision."
              action={<Button type="button" onClick={openTankAdjustmentCreate}>Calibrate tank</Button>}
            >
              <TableTankAdjustments
                items={activeVehicle?.tankAdjustmentHistory ?? []}
                onDelete={deleteTankAdjustment}
              />
            </Panel>

            <Panel title="Preventive alerts" subtitle="Status by remaining km and remaining days">
              <div className={cn("grid grid-cols-1 md:grid-cols-3", styles.c024)}>
                {preventiveRows.length === 0 && <p className={styles.c017}>No preventive items added.</p>}
                {preventiveRows.slice(0, 9).map((item) => (
                  <article key={item.id} className={cn(styles.c004, item.status === "Atrasado" ? styles.c005 : item.status === "Atencao" ? styles.c006 : styles.c007)}>
                    <p className={styles.c034}>{item.name}</p>
                    <p className={styles.c017}>
                      Next replacement: {integer.format(item.nextDueKm)} km ({formatDate(item.nextDueDate)})
                    </p>
                    <p className={styles.c035}>
                      <span className={styles.c036}>{preventiveStatusLabel(item.status)}</span> · {integer.format(item.kmRemaining)} km · {item.daysRemaining} days
                    </p>
                  </article>
                ))}
              </div>
            </Panel>

            <section className={cn("grid grid-cols-1 xl:grid-cols-2", styles.c037)}>
              <Panel title="Fuel entries" subtitle="Log consumption, cost, and full/partial tank" action={<Button type="button" onClick={openFuelCreate}>New</Button>}>
                <TableFuel items={activeVehicle?.fuelHistory ?? []} onEdit={editFuel} onDelete={deleteFuel} />
              </Panel>

              <Panel title="Maintenance" subtitle="Service history and next due items" action={<Button type="button" onClick={openMaintenanceCreate}>New</Button>}>
                <TableMaintenance items={activeVehicle?.maintenanceHistory ?? []} onEdit={editMaintenance} onDelete={deleteMaintenance} />
              </Panel>
            </section>

            <section className={cn("grid grid-cols-1 xl:grid-cols-2", styles.c037)}>
              <Panel title="Odometer readings" subtitle="Manual and automatic readings by source" action={<Button type="button" onClick={openOdometerCreate}>New</Button>}>
                <TableOdometer items={activeVehicle?.odometerHistory ?? []} onEdit={editOdometer} onDelete={deleteOdometer} />
              </Panel>

              <Panel title="Preventive plan" subtitle="Intervals by km and months with automatic maintenance generation" action={<Button type="button" onClick={openPreventiveCreate}>New</Button>}>
                <TablePreventive items={preventiveRows} onEdit={editPreventive} onDelete={deletePreventive} />
              </Panel>
            </section>
          </>
        )}
      </div>

      <ContextMenu
        state={vehicleCardMenuState}
        onClose={closeVehicleCardMenu}
        onSelect={handleVehicleCardContextAction}
      />

      <AddonModal open={activeModal === "car"} title={carEditVehicleId ? "Edit car details" : "New vehicle"} onClose={() => setActiveModal(null)}>
        <div className={cn("grid grid-cols-1 sm:grid-cols-2", styles.c027)}>
          <Input id="car-name" label="Name" placeholder="Name" value={carForm.name} onChange={(event) => setCarForm((prev) => ({ ...prev, name: event.target.value }))} />
          <Input id="car-model" label="Model" placeholder="Model" value={carForm.model} onChange={(event) => setCarForm((prev) => ({ ...prev, model: event.target.value }))} />
          <Input id="car-plate" label="Plate" placeholder="Plate" value={carForm.plate} onChange={(event) => setCarForm((prev) => ({ ...prev, plate: event.target.value }))} />
          <div className={styles.c020}>
            <label htmlFor="car-fuel-type" className={styles.c038}>
              Fuel type
            </label>
            <Dropdown
              buttonId="car-fuel-type"
              ariaLabel="Fuel type"
              value={carForm.fuelType}
              onChange={(value) => setCarForm((prev) => ({ ...prev, fuelType: String(value) as FuelType }))}
              options={fuelTypes.map((type) => ({
                value: type,
                label: fuelTypeLabel(type),
              }))}
            />
          </div>
          <Input id="car-tank-capacity" label="Tank capacity (L)" type="number" min={1} step="0.1" placeholder="Tank capacity (L)" value={carForm.tankCapacityLiters} onChange={(event) => setCarForm((prev) => ({ ...prev, tankCapacityLiters: event.target.value }))} />
          <Input id="car-reserve-size" label="Reserve size (L)" type="number" min={0} step="0.1" placeholder="Reserve size (L)" value={carForm.reserveLiters} onChange={(event) => setCarForm((prev) => ({ ...prev, reserveLiters: event.target.value }))} />
          <FuelLevelScaleField
            className="sm:col-span-2"
            label="Tank level"
            inputId="car-tank-level"
            value={carForm.tankLevelPercent}
            onChange={(value) => setCarForm((prev) => ({ ...prev, tankLevelPercent: value }))}
            tankCapacityLiters={parseDraftNumber(carForm.tankCapacityLiters)}
            reserveLiters={parseDraftNumber(carForm.reserveLiters)}
          />
        </div>
        <div className={styles.c039}>
          <Button type="button" onClick={saveCar}>{carEditVehicleId ? "Save" : "Create vehicle"}</Button>
          <Button type="button" variant="outline" onClick={() => setActiveModal(null)}>Cancel</Button>
        </div>
      </AddonModal>

      <AddonModal open={activeModal === "fuel"} title={fuelEditId ? "Edit fuel entry" : "New fuel entry"} onClose={() => setActiveModal(null)}>
        <div className={cn("grid grid-cols-1 sm:grid-cols-2", styles.c027)}>
          <Input id="fuel-date" label="Date" type="date" value={fuelForm.date} onChange={(event) => setFuelForm((prev) => ({ ...prev, date: event.target.value }))} />
          <Input id="fuel-odometer" label="Odometer km" type="number" min={1} placeholder="Odometer km" value={fuelForm.odometerKm} onChange={(event) => setFuelForm((prev) => ({ ...prev, odometerKm: event.target.value }))} />
          <Input id="fuel-liters" label="Liters" type="number" min={0.1} step="0.01" placeholder="Liters" value={fuelForm.liters} onChange={(event) => setFuelForm((prev) => ({ ...prev, liters: event.target.value }))} />
          <Input id="fuel-total-cost" label="Total cost" type="number" min={0} step="0.01" placeholder="Total cost" value={fuelForm.totalCost} onChange={(event) => setFuelForm((prev) => ({ ...prev, totalCost: event.target.value }))} />
          <div className={styles.c020}>
            <span className={styles.c038}>Fuel type</span>
            <Dropdown
              buttonId="fuel-type"
              ariaLabel="Fuel type"
              value={fuelForm.fuelType}
              onChange={(value) => setFuelForm((prev) => ({ ...prev, fuelType: String(value) as FuelType }))}
              options={fuelTypes.map((type) => ({
                value: type,
                label: fuelTypeLabel(type),
              }))}
            />
          </div>
          <Input id="fuel-station" label="Station (optional)" placeholder="Station (optional)" value={fuelForm.station} onChange={(event) => setFuelForm((prev) => ({ ...prev, station: event.target.value }))} />
          <div className={cn("sm:col-span-2", styles.c020)}>
            <span className={styles.c038}>Note</span>
            <textarea className={styles.c040} rows={2} placeholder="Note" value={fuelForm.note} onChange={(event) => setFuelForm((prev) => ({ ...prev, note: event.target.value }))} />
          </div>
          <div className={cn("sm:col-span-2", styles.c041)}>
            <Switch checked={fuelForm.fullTank} onCheckedChange={(value) => setFuelForm((prev) => ({ ...prev, fullTank: value }))} />
            <span className={styles.c017}>Full tank</span>
          </div>
        </div>
        <div className={styles.c039}>
          <Button type="button" onClick={submitFuel}>{fuelEditId ? "Update" : "Save"}</Button>
          <Button type="button" variant="outline" onClick={() => setActiveModal(null)}>Cancel</Button>
        </div>
      </AddonModal>

      <AddonModal open={activeModal === "maintenance"} title={maintenanceEditId ? "Edit maintenance" : "New maintenance"} onClose={() => setActiveModal(null)}>
        <div className={cn("grid grid-cols-1 sm:grid-cols-2", styles.c027)}>
          <Input type="date" value={maintenanceForm.date} onChange={(event) => setMaintenanceForm((prev) => ({ ...prev, date: event.target.value }))} />
          <Input type="number" min={1} placeholder="Odometer km" value={maintenanceForm.odometerKm} onChange={(event) => setMaintenanceForm((prev) => ({ ...prev, odometerKm: event.target.value }))} />
          <Input className="sm:col-span-2" placeholder="Service" value={maintenanceForm.service} onChange={(event) => setMaintenanceForm((prev) => ({ ...prev, service: event.target.value }))} />
          <Input type="number" min={0} step="0.01" placeholder="Cost" value={maintenanceForm.cost} onChange={(event) => setMaintenanceForm((prev) => ({ ...prev, cost: event.target.value }))} />
          <Input placeholder="Workshop" value={maintenanceForm.workshop} onChange={(event) => setMaintenanceForm((prev) => ({ ...prev, workshop: event.target.value }))} />
          <Input type="number" min={1} placeholder="Next km" value={maintenanceForm.nextDueKm} onChange={(event) => setMaintenanceForm((prev) => ({ ...prev, nextDueKm: event.target.value }))} />
          <Input type="date" value={maintenanceForm.nextDueDate} onChange={(event) => setMaintenanceForm((prev) => ({ ...prev, nextDueDate: event.target.value }))} />
          <textarea className={cn("sm:col-span-2", styles.c040)} rows={2} placeholder="Note" value={maintenanceForm.note} onChange={(event) => setMaintenanceForm((prev) => ({ ...prev, note: event.target.value }))} />
        </div>
        <div className={styles.c039}>
          <Button type="button" onClick={submitMaintenance}>{maintenanceEditId ? "Update" : "Save"}</Button>
          <Button type="button" variant="outline" onClick={() => setActiveModal(null)}>Cancel</Button>
        </div>
      </AddonModal>

      <AddonModal open={activeModal === "odometer"} title={odometerEditId ? "Edit odometer reading" : "New odometer reading"} onClose={() => setActiveModal(null)} size="sm">
        <div className={cn("grid grid-cols-1", styles.c027)}>
          <Input type="date" value={odometerForm.date} onChange={(event) => setOdometerForm((prev) => ({ ...prev, date: event.target.value }))} />
          <Input type="number" min={1} placeholder="Odometer km" value={odometerForm.odometerKm} onChange={(event) => setOdometerForm((prev) => ({ ...prev, odometerKm: event.target.value }))} />
          <textarea className={styles.c040} rows={2} placeholder="Note" value={odometerForm.note} onChange={(event) => setOdometerForm((prev) => ({ ...prev, note: event.target.value }))} />
        </div>
        <div className={styles.c039}>
          <Button type="button" onClick={submitOdometer}>{odometerEditId ? "Update" : "Save"}</Button>
          <Button type="button" variant="outline" onClick={() => setActiveModal(null)}>Cancel</Button>
        </div>
      </AddonModal>

      <AddonModal open={activeModal === "tank-adjustment"} title="Calibrate tank level" onClose={() => setActiveModal(null)} size="sm">
        <div className={cn("grid grid-cols-1", styles.c027)}>
          <Input
            label="Date"
            type="date"
            value={tankAdjustmentForm.date}
            onChange={(event) => setTankAdjustmentForm((prev) => ({ ...prev, date: event.target.value }))}
          />
          <Input
            label="Odometer km"
            type="number"
            min={0}
            placeholder="Odometer km"
            value={tankAdjustmentForm.odometerKm}
            onChange={(event) => setTankAdjustmentForm((prev) => ({ ...prev, odometerKm: event.target.value }))}
          />
          <FuelLevelScaleField
            label="Actual tank level (%)"
            inputId="tank-adjustment-actual-level"
            value={tankAdjustmentForm.actualPercent}
            onChange={(value) => setTankAdjustmentForm((prev) => ({ ...prev, actualPercent: value }))}
            tankCapacityLiters={activeVehicle?.car.tankCapacityLiters ?? 0}
            reserveLiters={activeVehicle?.car.reserveLiters ?? 0}
          />
          <textarea
            className={styles.c040}
            rows={2}
            placeholder="Note"
            value={tankAdjustmentForm.note}
            onChange={(event) => setTankAdjustmentForm((prev) => ({ ...prev, note: event.target.value }))}
          />
        </div>
        <div className={styles.c039}>
          <Button type="button" onClick={submitTankAdjustment}>Save calibration</Button>
          <Button type="button" variant="outline" onClick={() => setActiveModal(null)}>Cancel</Button>
        </div>
      </AddonModal>

      <AddonModal open={activeModal === "preventive"} title={preventiveEditId ? "Edit preventive plan" : "New preventive plan"} onClose={() => setActiveModal(null)}>
        <div className={cn("grid grid-cols-1 sm:grid-cols-2", styles.c027)}>
          <Input className="sm:col-span-2" placeholder="Preventive item" value={preventiveForm.name} onChange={(event) => setPreventiveForm((prev) => ({ ...prev, name: event.target.value }))} />
          <Input type="number" min={1} placeholder="Interval km" value={preventiveForm.intervalKm} onChange={(event) => setPreventiveForm((prev) => ({ ...prev, intervalKm: event.target.value }))} />
          <Input type="number" min={1} placeholder="Interval months" value={preventiveForm.intervalMonths} onChange={(event) => setPreventiveForm((prev) => ({ ...prev, intervalMonths: event.target.value }))} />
          <Input type="number" min={1} placeholder="Last km" value={preventiveForm.lastDoneKm} onChange={(event) => setPreventiveForm((prev) => ({ ...prev, lastDoneKm: event.target.value }))} />
          <Input type="date" value={preventiveForm.lastDoneDate} onChange={(event) => setPreventiveForm((prev) => ({ ...prev, lastDoneDate: event.target.value }))} />
          <Input type="number" min={0} step="0.01" placeholder="Estimated cost" value={preventiveForm.estimatedCost} onChange={(event) => setPreventiveForm((prev) => ({ ...prev, estimatedCost: event.target.value }))} />
          <textarea className={cn("sm:col-span-2", styles.c040)} rows={2} placeholder="Note" value={preventiveForm.note} onChange={(event) => setPreventiveForm((prev) => ({ ...prev, note: event.target.value }))} />
        </div>
        <div className={styles.c039}>
          <Button type="button" onClick={submitPreventive}>{preventiveEditId ? "Update" : "Save"}</Button>
          <Button type="button" variant="outline" onClick={() => setActiveModal(null)}>Cancel</Button>
        </div>
      </AddonModal>
    </>
  );
}

function Panel({ title, subtitle, action, children }: { title: string; subtitle: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.c031}>
      <div className={styles.c025}>
        <div className={styles.c020}>
          <h3 className={styles.c026}>{title}</h3>
          <p className={styles.c017}>{subtitle}</p>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function FuelLevelScaleField({
  label,
  value,
  onChange,
  tankCapacityLiters,
  reserveLiters,
  inputId,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  tankCapacityLiters: number;
  reserveLiters: number;
  inputId: string;
  className?: string;
}) {
  const safeLevel = parseDraftPercent(value);
  const safeCapacity = tankCapacityLiters > 0 ? tankCapacityLiters : 0;
  const safeReserve = safeCapacity > 0 ? Math.min(Math.max(reserveLiters, 0), safeCapacity) : 0;
  const reservePercent = safeCapacity > 0 ? clampPercent((safeReserve / safeCapacity) * 100) : 0;
  const currentLiters = safeCapacity > 0 ? (safeCapacity * safeLevel) / 100 : 0;
  const fillClassName =
    safeLevel <= reservePercent
      ? styles.levelScaleFillDanger
      : safeLevel <= 35
        ? styles.levelScaleFillWarning
        : styles.levelScaleFillSuccess;
  const marks = [0, 25, 50, 75, 100];

  return (
    <div className={cn(styles.levelScaleField, className)}>
      <div className={styles.levelScaleHeader}>
        <span className={styles.levelScaleLabel}>{label}</span>
        <span className={styles.levelScaleValue}>
          {decimal.format(safeLevel)}%
          {safeCapacity > 0 ? ` · ${decimal.format(currentLiters)} / ${decimal.format(safeCapacity)} L` : ""}
        </span>
      </div>

      <div className={styles.levelScaleBody}>
        <div className={styles.levelScaleRail}>
          <div className={styles.levelScaleInteractive}>
            <div className={styles.levelScaleTrack} aria-hidden="true">
              {reservePercent > 0 ? <div className={styles.levelScaleReserveBand} style={{ width: `${reservePercent}%` }} /> : null}
              <div className={cn(styles.levelScaleFill, fillClassName)} style={{ width: `${safeLevel}%` }} />
              {reservePercent > 0 && reservePercent < 100 ? (
                <div className={styles.levelScaleReserveMarker} style={{ left: `${reservePercent}%` }} />
              ) : null}
            </div>
            <input
              id={inputId}
              className={styles.levelScaleSlider}
              type="range"
              min={0}
              max={100}
              step={0.5}
              value={safeLevel}
              onChange={(event) => onChange(event.target.value)}
              aria-label={label}
            />
          </div>

          <div className={styles.levelScaleTicks} aria-hidden="true">
            {marks.map((mark) => (
              <div key={mark} className={styles.levelScaleTick}>
                <span className={styles.levelScaleTickLine} />
                <span className={styles.levelScaleTickLabel}>{mark}%</span>
              </div>
            ))}
          </div>

          <div className={styles.levelScaleMeta}>
            <span>{safeCapacity > 0 ? `${decimal.format(currentLiters)} L now` : "Set tank capacity to see liters"}</span>
            <span className={reservePercent > 0 ? styles.levelScaleReserveText : undefined}>
              {reservePercent > 0 ? `Reserve at ${decimal.format(reservePercent)}%` : "No reserve configured"}
            </span>
          </div>
        </div>

        <div className={styles.levelScaleValueInput}>
          <Input
            id={`${inputId}-exact`}
            label="Exact value (%)"
            type="number"
            min={0}
            max={100}
            step="0.1"
            placeholder="Exact value (%)"
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      </div>
    </div>
  );
}

function InfoPill({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.c042}>
      <p className={styles.c030}>{label}</p>
      <p className={styles.c043}>{value}</p>
    </div>
  );
}

function FuelLevelBar({
  tankCapacityLiters,
  tankLevelPercent,
  reserveLiters,
  compact = false,
  interactive = false,
  onLevelChange,
}: {
  tankCapacityLiters: number;
  tankLevelPercent: number;
  reserveLiters: number;
  compact?: boolean;
  interactive?: boolean;
  onLevelChange?: (value: number) => void;
}) {
  const safeCapacity = tankCapacityLiters > 0 ? tankCapacityLiters : 1;
  const safeLevel = clampPercent(tankLevelPercent);
  const safeReserve = Math.min(Math.max(reserveLiters, 0), safeCapacity);
  const reservePercent = clampPercent((safeReserve / safeCapacity) * 100);
  const rulerTicks = Array.from({ length: 21 }, (_, index) => index * 5);
  const currentLiters = (safeCapacity * safeLevel) / 100;
  const onReserve = currentLiters <= safeReserve;

  const nonReserveFillColor = safeLevel <= 35 ? "var(--orange-100)" : "var(--green-100)";
  const reserveFillWidth = Math.min(safeLevel, reservePercent);
  const nonReserveFillWidth = Math.max(safeLevel - reservePercent, 0);

  return (
    <div className={cn(styles.c008, compact ? styles.c009 : styles.c010, styles.c011)}>
      <div className={styles.c044}>
        <span>Fuel level</span>
        <span>{decimal.format(safeLevel)}%</span>
      </div>
      <div
        className={cn(styles.c045, interactive ? styles.fuelBarInteractive : styles.c046)}
        role="progressbar"
        aria-label="Fuel tank level"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(safeLevel)}
      >
        <div
          className={styles.c047}
          style={{ width: `${reservePercent}%` }}
          aria-hidden="true"
        />
        {reserveFillWidth > 0 ? (
          <div
            className={cn(
              styles.c048,
              reserveFillWidth >= safeLevel ? styles.c049 : styles.c050,
            )}
            style={{ width: `${reserveFillWidth}%` }}
          />
        ) : null}
        {nonReserveFillWidth > 0 ? (
          <div
            className={cn(
              styles.c051,
              reserveFillWidth > 0 ? styles.c052 : styles.c049,
            )}
            style={{
              left: `${reservePercent}%`,
              width: `${nonReserveFillWidth}%`,
              backgroundColor: nonReserveFillColor,
            }}
          />
        ) : null}
        <div
          className={styles.c053}
          style={{ left: `${reservePercent}%` }}
          aria-hidden="true"
        />
        {interactive ? (
          <input
            className={styles.fuelBarSlider}
            type="range"
            min={0}
            max={100}
            step={0.5}
            value={safeLevel}
            onChange={(event) => onLevelChange?.(clampPercent(Number(event.target.value)))}
            aria-label="Adjust fuel level"
          />
        ) : null}
      </div>
      <div className={styles.c054}>
        <span className={styles.c022}>
          {decimal.format(currentLiters)} / {decimal.format(safeCapacity)} L
        </span>
        <span className={onReserve ? styles.c055 : styles.c022}>
          {onReserve ? `On reserve (${decimal.format(safeReserve)} L)` : `Reserve: ${decimal.format(safeReserve)} L`}
        </span>
      </div>
      {interactive ? (
        <div className={styles.fuelBarRuler} aria-hidden="true">
          <div className={styles.fuelBarTicks}>
            {rulerTicks.map((tick) => {
              const isMajor = tick === 0 || tick === 50 || tick === 100;
              const isMedium = !isMajor && tick % 25 === 0;
              const inReserveZone = tick <= reservePercent;

              return (
                <span
                  key={tick}
                  className={cn(
                    styles.fuelBarTick,
                    isMajor ? styles.fuelBarTickMajor : undefined,
                    isMedium ? styles.fuelBarTickMedium : undefined,
                    inReserveZone ? styles.fuelBarTickReserve : undefined,
                  )}
                />
              );
            })}
          </div>
          <div className={styles.fuelBarLabels}>
            <span className={styles.fuelBarLabelEdge}>E</span>
            <span className={styles.fuelBarLabelCenter}>1/2</span>
            <span className={styles.fuelBarLabelEdge}>F</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function MetricCard({ title, value, hint, tone }: { title: string; value: string; hint: string; tone: "success" | "danger" | "warning" | "info" }) {
  const toneClass =
    tone === "success"
      ? styles.c014
      : tone === "danger"
        ? styles.c029
        : tone === "warning"
          ? styles.c015
          : styles.c056;

  return (
    <article className={styles.c057}>
      <p className={styles.c058}>{title}</p>
      <p className={cn(styles.c012, toneClass)}>{value}</p>
      <p className={styles.c030}>{hint}</p>
    </article>
  );
}

function TableFuel({ items, onEdit, onDelete }: { items: FuelLog[]; onEdit: (item: FuelLog) => void; onDelete: (id: string) => void }) {
  const {
    state: contextState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<FuelLog>();

  const contextOptions: ContextMenuOption[] = [
    { value: "edit", label: "Edit" },
    { value: "delete", label: "Delete", destructive: true },
  ];

  return (
    <>
      <div className={styles.c059}>
        <table className={styles.c060}>
          <thead>
            <tr className={styles.c061}>
              <th className={styles.c013}>Date</th>
              <th className={styles.c013}>Km</th>
              <th className={styles.c013}>Liters</th>
              <th className={styles.c013}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td className={styles.c062} colSpan={4}>No records.</td>
              </tr>
            )}
            {items.map((item) => (
              <tr
                key={item.id}
                className={styles.c063}
                onDoubleClick={() => onEdit(item)}
                onContextMenu={(event) => openContextMenu(event, contextOptions, item)}
              >
                <td className={styles.c013}>{formatDate(item.date)}</td>
                <td className={styles.c013}>{integer.format(item.odometerKm)}</td>
                <td className={styles.c013}>{decimal.format(item.liters)}</td>
                <td className={styles.c013}>{currency.format(item.totalCost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ContextMenu
        state={contextState}
        onClose={closeContextMenu}
        onSelect={(value, payload) => {
          if (value === "edit") {
            onEdit(payload);
            return;
          }
          if (value === "delete") {
            onDelete(payload.id);
          }
        }}
      />
    </>
  );
}

function TableMaintenance({ items, onEdit, onDelete }: { items: MaintenanceLog[]; onEdit: (item: MaintenanceLog) => void; onDelete: (id: string) => void }) {
  const {
    state: contextState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<MaintenanceLog>();

  const contextOptions: ContextMenuOption[] = [
    { value: "edit", label: "Edit" },
    { value: "delete", label: "Delete", destructive: true },
  ];

  return (
    <>
      <div className={styles.c059}>
        <table className={styles.c060}>
          <thead>
            <tr className={styles.c061}>
              <th className={styles.c013}>Date</th>
              <th className={styles.c013}>Service</th>
              <th className={styles.c013}>Cost</th>
              <th className={styles.c013}>Next</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td className={styles.c062} colSpan={4}>No records.</td>
              </tr>
            )}
            {items.map((item) => (
              <tr
                key={item.id}
                className={styles.c063}
                onDoubleClick={() => onEdit(item)}
                onContextMenu={(event) => openContextMenu(event, contextOptions, item)}
              >
                <td className={styles.c013}>{formatDate(item.date)}</td>
                <td className={styles.c013}>{item.service}</td>
                <td className={styles.c013}>{currency.format(item.cost)}</td>
                <td className={styles.c013}>{item.nextDueKm ? `${integer.format(item.nextDueKm)} km` : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ContextMenu
        state={contextState}
        onClose={closeContextMenu}
        onSelect={(value, payload) => {
          if (value === "edit") {
            onEdit(payload);
            return;
          }
          if (value === "delete") {
            onDelete(payload.id);
          }
        }}
      />
    </>
  );
}

function TableOdometer({ items, onEdit, onDelete }: { items: OdometerLog[]; onEdit: (item: OdometerLog) => void; onDelete: (id: string) => void }) {
  const {
    state: contextState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<OdometerLog>();

  return (
    <>
      <div className={styles.c059}>
        <table className={styles.c060}>
          <thead>
            <tr className={styles.c061}>
              <th className={styles.c013}>Date</th>
              <th className={styles.c013}>Km</th>
              <th className={styles.c013}>Source</th>
              <th className={styles.c013}>Note</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td className={styles.c062} colSpan={4}>No records.</td>
              </tr>
            )}
            {items.map((item) => {
              const canEdit = !item.sourceType || item.sourceType === "manual";
              const options: ContextMenuOption[] = [
                { value: "edit", label: "Edit", disabled: !canEdit },
                { value: "delete", label: "Delete", destructive: true, disabled: !canEdit },
              ];

              return (
                <tr
                  key={item.id}
                  className={styles.c063}
                  onDoubleClick={() => {
                    if (canEdit) {
                      onEdit(item);
                    }
                  }}
                  onContextMenu={(event) => openContextMenu(event, options, item)}
                >
                  <td className={styles.c013}>{formatDate(item.date)}</td>
                  <td className={styles.c013}>{integer.format(item.odometerKm)}</td>
                  <td className={styles.c013}>{odometerSourceLabel(item.sourceType)}</td>
                  <td className={styles.c013}>{item.note ?? "-"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ContextMenu
        state={contextState}
        onClose={closeContextMenu}
        onSelect={(value, payload) => {
          if (value === "edit") {
            onEdit(payload);
            return;
          }
          if (value === "delete") {
            onDelete(payload.id);
          }
        }}
      />
    </>
  );
}

function TableTankAdjustments({ items, onDelete }: { items: TankAdjustmentLog[]; onDelete: (id: string) => void }) {
  const {
    state: contextState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<TankAdjustmentLog>();

  const contextOptions: ContextMenuOption[] = [
    { value: "delete", label: "Delete", destructive: true },
  ];

  const orderedItems = [...items].sort((left, right) => compareByKmThenDate(right, left));

  return (
    <>
      <div className={styles.c059}>
        <table className={styles.c060}>
          <thead>
            <tr className={styles.c061}>
              <th className={styles.c013}>Date</th>
              <th className={styles.c013}>Km</th>
              <th className={styles.c013}>Estimated %</th>
              <th className={styles.c013}>Actual %</th>
              <th className={styles.c013}>Error</th>
              <th className={styles.c013}>Note</th>
            </tr>
          </thead>
          <tbody>
            {orderedItems.length === 0 && (
              <tr>
                <td className={styles.c062} colSpan={6}>No calibration records yet.</td>
              </tr>
            )}
            {orderedItems.map((item) => (
              <tr
                key={item.id}
                className={styles.c063}
                onContextMenu={(event) => openContextMenu(event, contextOptions, item)}
              >
                <td className={styles.c013}>{formatDate(item.date)}</td>
                <td className={styles.c013}>{integer.format(item.odometerKm)}</td>
                <td className={styles.c013}>{decimal.format(item.estimatedPercent)}%</td>
                <td className={styles.c013}>{decimal.format(item.actualPercent)}%</td>
                <td className={cn(styles.c013, Math.abs(item.errorPercent) <= TANK_RELIABILITY_MAX_MAE_PERCENT ? styles.c014 : styles.c015)}>
                  {item.errorPercent >= 0 ? "+" : ""}
                  {decimal.format(item.errorPercent)} p.p.
                </td>
                <td className={styles.c013}>{item.note ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ContextMenu
        state={contextState}
        onClose={closeContextMenu}
        onSelect={(value, payload) => {
          if (value === "delete") {
            onDelete(payload.id);
          }
        }}
      />
    </>
  );
}

function TablePreventive({ items, onEdit, onDelete }: { items: PreventiveRow[]; onEdit: (item: PreventiveItem) => void; onDelete: (id: string) => void }) {
  const {
    state: contextState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<PreventiveRow>();

  const contextOptions: ContextMenuOption[] = [
    { value: "edit", label: "Edit" },
    { value: "delete", label: "Delete", destructive: true },
  ];

  return (
    <>
      <div className={styles.c059}>
        <table className={styles.c060}>
          <thead>
            <tr className={styles.c061}>
              <th className={styles.c013}>Item</th>
              <th className={styles.c013}>Interval</th>
              <th className={styles.c013}>Next replacement</th>
              <th className={styles.c013}>Status</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td className={styles.c062} colSpan={4}>No records.</td>
              </tr>
            )}
            {items.map((item) => (
              <tr
                key={item.id}
                className={styles.c063}
                onDoubleClick={() => onEdit(item)}
                onContextMenu={(event) => openContextMenu(event, contextOptions, item)}
              >
                <td className={styles.c013}>{item.name}</td>
                <td className={styles.c013}>{integer.format(item.intervalKm)} km / {item.intervalMonths} months</td>
                <td className={styles.c013}>{integer.format(item.nextDueKm)} km - {formatDate(item.nextDueDate)}</td>
                <td className={styles.c013}>
                  <Badge variant="secondary" className={item.status === "Atrasado" ? styles.c029 : item.status === "Atencao" ? styles.c015 : styles.c014}>
                    {preventiveStatusLabel(item.status)}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ContextMenu
        state={contextState}
        onClose={closeContextMenu}
        onSelect={(value, payload) => {
          if (value === "edit") {
            onEdit(payload);
            return;
          }
          if (value === "delete") {
            onDelete(payload.id);
          }
        }}
      />
    </>
  );
}
