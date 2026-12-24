import { Prisma, PrismaClient } from "@prisma/client";
import { applyResolvedDatabaseEnv } from "@/lib/db/resolve-database-env.mjs";

applyResolvedDatabaseEnv({ purpose: "runtime" });

const PRISMA_CACHE_KEY = "__cotizador_prisma_client__" as const;
const PRISMA_FINGERPRINT_KEY = "__cotizador_prisma_fingerprint__" as const;

/** Delegates that must exist after `prisma generate`; used to bust stale dev caches. */
const REQUIRED_DELEGATES = [
  "staffAccount",
  "staffInvite",
  "quoteActivity",
  "clientActivity",
  "clientQuotation",
  "clientQuotationActivity",
  "planReview",
  "companyAgreement",
  "calendlyBooking",
  "zoomMeeting",
  "appMeta",
  "sendpulseBotLine",
  "sendpulseWebhookEvent",
  "websiteJourneyEvent",
] as const;

const globalForPrisma = globalThis as unknown as {
  [PRISMA_CACHE_KEY]?: PrismaClient;
  [PRISMA_FINGERPRINT_KEY]?: string;
};

function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["warn", "error"]
        : ["error"],
  });
}

/**
 * Fingerprint del schema generado.
 * En Next/Turbopack `Prisma.dmmf` a veces no está disponible en runtime;
 * en ese caso caemos a versión + delegates para no tumbar auth/APIs.
 */
function computeSchemaFingerprint(): string {
  const datamodel = Prisma.dmmf?.datamodel;
  if (!datamodel?.models?.length) {
    const version =
      typeof Prisma.prismaVersion?.client === "string"
        ? Prisma.prismaVersion.client
        : "unknown";
    return `fallback:${version}:${REQUIRED_DELEGATES.join(",")}`;
  }

  const models = datamodel.models
    .map(
      (model) =>
        `${model.name}:{${model.fields.map((field) => field.name).join(",")}}`,
    )
    .sort()
    .join("|");
  const enums = (datamodel.enums ?? [])
    .map(
      (entry) =>
        `${entry.name}:${entry.values.map((value) => value.name).join("|")}`,
    )
    .sort()
    .join(";");
  return `${models}#${enums}`;
}

function hasRequiredDelegates(client: PrismaClient): boolean {
  return REQUIRED_DELEGATES.every(
    (delegate) => delegate in client && client[delegate as keyof PrismaClient],
  );
}

export function getPrismaClient(): PrismaClient {
  const fingerprint = computeSchemaFingerprint();
  const cached = globalForPrisma[PRISMA_CACHE_KEY];
  const cachedFingerprint = globalForPrisma[PRISMA_FINGERPRINT_KEY];

  if (
    cached &&
    (cachedFingerprint !== fingerprint || !hasRequiredDelegates(cached))
  ) {
    void cached.$disconnect().catch(() => undefined);
    delete globalForPrisma[PRISMA_CACHE_KEY];
    delete globalForPrisma[PRISMA_FINGERPRINT_KEY];
  }

  if (!globalForPrisma[PRISMA_CACHE_KEY]) {
    globalForPrisma[PRISMA_CACHE_KEY] = createPrismaClient();
    globalForPrisma[PRISMA_FINGERPRINT_KEY] = fingerprint;
  }

  return globalForPrisma[PRISMA_CACHE_KEY]!;
}

/** Revalida la caché en cada acceso (evita clientes Prisma obsoletos en dev/HMR). */
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, property, receiver) {
    const client = getPrismaClient();
    const value = Reflect.get(client, property, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
  has(_target, property) {
    return Reflect.has(getPrismaClient(), property);
  },
});
