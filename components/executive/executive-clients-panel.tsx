"use client";

import { AUTOMATIC_CLIENT_ASSIGNMENT_ENABLED } from "@/lib/client-pipeline/assignment-policy";
import { ArrowUp, ArrowDown, ChevronDown, Columns3, Plus, Search } from "lucide-react";
import { ClientFilterMultiselect } from "./client-filter-multiselect";
import { filterClientList, compareClientListValues } from "@/lib/client-pipeline/client-list-filter";

import { formatAnnualityMonth } from "@/lib/client-profile/annuality";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  IconCalendar,
  IconClock,
  IconEye,
  IconLayoutCards,
  IconLayoutTable,
  IconMail,
  IconPhone,
  IconUsers,
  IconWhatsApp,
} from "@/components/executive/executive-icons";
import {
  AdminPanel,
  AdminRefreshButton,
  AdminTable,
  AdminTableBody,
  AdminTableCard,
  AdminTableCell,
  AdminTableHead,
  AdminTableHeaderCell,
  AdminTableRow,
  AdminRowActions,
  AdminFormModal,
  TableCellStack,
} from "@/components/admin/admin-data-table";
import {
  assignClientToExecutive,
  distributeUnassignedClients,
} from "@/lib/api/admin-client";
import type { StaffMeResponse } from "@/lib/auth/types";
import { useExecutiveAccountsQuery } from "@/hooks/query/use-executive-accounts-query";
import { useExecutiveClientsQuery } from "@/hooks/query/use-executive-clients-query";
import { useClientBoardQuotationsQuery } from "@/hooks/query/use-client-quotations-query";
import {
  invalidateExecutiveClients,
  upsertExecutiveClientCache,
} from "@/lib/query/executive-cache";
import { canManageClientPortfolioAsExecutive } from "@/lib/auth/staff-role";
import {
  isReturnedClientForExecutive,
  isTrackingOnlyForExecutive,
} from "@/lib/client-pipeline/tracking";
import {
  CLIENT_GESTION_FILTER_OPTIONS,
  DEFAULT_CLIENT_GESTION_FILTERS,
} from "@/lib/client-pipeline/client-gestion-filter";
import { ClientPipelineStatusBadge } from "@/components/executive/client-pipeline-status-badge";
import { ClientPlanSummary } from "@/components/executive/client-plan-summary";
import { ClientOriginBadge } from "@/components/executive/client-origin-badge";
import { ClientRutCell } from "@/components/executive/client-rut-cell";
import { CreateClientModal } from "@/components/executive/create-client-modal";
import { ExecutiveAccountDetailView } from "@/components/executive/executive-account-detail-view";
import { ExecutiveClientDetailView } from "@/components/executive/executive-client-detail-view";
import { ClientPortfolioCard, type ClientPortfolioCardProps } from "@/components/executive/client-portfolio-card";
import { ClientStatusBoard } from "@/components/executive/client-status-board";
import { CLIENT_BOARD_QUICK_FILTERS, isClientBoardWorkStatus } from "@/lib/executive/client-board";
import {
  CLIENT_ORIGIN_FILTER_OPTIONS,
  CLIENTS_SORT_OPTIONS,
  readClientListPreferences,
  saveClientListPreferences,
  type ClientListPreferences,
  type ClientsSortKey,
} from "@/lib/executive/client-list-preferences";
import {
  buildClientWhatsAppMessage,
  CLIENT_PIPELINE_STATUS_LABELS,
  CLIENT_PIPELINE_STATUS_OPTIONS,
} from "@/lib/client-pipeline/constants";
import {
  AGENDA_URGENCY_LABELS,
  agendaUrgencyChipClasses,
  agendaUrgencyFromIso,
  type AgendaUrgency,
} from "@/lib/client-pipeline/agenda-urgency";
import { countExecutiveAgendaStats } from "@/lib/client-pipeline/agenda-stats";
import { buildWhatsAppUrl } from "@/lib/partner-entity/theme";
import {
  STAFF_CLIENT_ID_QUERY,
  STAFF_EXECUTIVE_ID_QUERY,
  staffClientHref,
  staffExecutiveHref,
  staffSectionHref,
} from "@/lib/staff/staff-sections";
import { openStaffClient, returnToStaffClientOrigin } from "@/lib/staff/staff-client-navigation";
import { touchTarget, ui } from "@/lib/ui-tokens";
import { joinClasses } from "@/lib/utils";
import { formatPersonDisplayName } from "@/lib/format-person-name";
import type { UserRecord } from "@/types/user";
import { CLIENT_ORIGIN_LABELS } from "@/components/executive/client-origin-badge";

export interface ExecutiveClientsPanelProps {
  session: StaffMeResponse;
  onNotify: (message: string, tone?: "success" | "error") => void;
}

function formatDateParts(value: string): { date: string; time: string } {
  const date = new Date(value);
  return {
    date: new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      dateStyle: "short",
    }).format(date),
    time: new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      timeStyle: "short",
    }).format(date),
  };
}

function RegistroDateTime({ value }: { value: string }) {
  const { date, time } = formatDateParts(value);
  return (
    <span className="flex flex-col leading-tight tabular-nums">
      <span className="text-xs font-semibold text-primary-dark sm:text-sm">
        {date}
      </span>
      <span className="text-[11px] font-medium text-primary/80 sm:text-xs">
        {time}
      </span>
    </span>
  );
}

function TableScheduleChip({
  icon,
  label,
  value,
  urgency,
}: {
  icon: ReactNode;
  label: string;
  value?: string | null;
  urgency: AgendaUrgency;
}) {
  const tone = agendaUrgencyChipClasses(urgency);
  return (
    <div
      className={joinClasses(
        "inline-flex max-w-full items-start gap-1.5 rounded-md px-1 py-0.5",
        tone.shell,
      )}
      title={`${label}: ${AGENDA_URGENCY_LABELS[urgency]}`}
    >
      <span
        className={joinClasses(
          "mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full",
          tone.icon,
        )}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span
          className={joinClasses(
            "block truncate text-[10px] font-semibold uppercase tracking-wide",
            tone.label,
          )}
        >
          {label}
        </span>
        {value ? (
          <span
            className={joinClasses(
              "block truncate text-[11px] font-semibold tabular-nums leading-snug",
              tone.value,
            )}
          >
            {value}
          </span>
        ) : null}
      </span>
    </div>
  );
}

function scheduleUrgencyForClient(
  iso: string | null | undefined,
  pipelineStatus: UserRecord["pipelineStatus"],
): AgendaUrgency {
  const closed = pipelineStatus === "RECEPCIONADO" || pipelineStatus === "PERDIDO";
  return agendaUrgencyFromIso(iso, closed);
}

function formatNextCallAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago",
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, "es", { sensitivity: "base", numeric: true });
}

function resolveRegisteredByLabel(client: UserRecord): string {
  if (client.registeredByName?.trim()) {
    return formatPersonDisplayName(client.registeredByName);
  }
  switch (client.clientOrigin) {
    case "COTIZADOR":
      return "Cotizador";
    case "FORMULARIO_WEB":
      return "Formulario web";
    case "CAMPANA_LEAD_WHATSAPP":
      return "Campaña WhatsApp";
    case "CAMPANA_ISAPRES_PREMIUM":
      return "Campaña Isapres Premium";
    case "CAMPANA_CONSALUD":
      return "Campaña Consalud";
    case "CAMPANA_BANMEDICA":
      return "Campaña Banmédica";
    case "CAMPANA_COLMENA":
      return "Campaña Colmena";
    case "CAMPANA_CRUZ_BLANCA":
      return "Campaña Cruz Blanca";
    case "CAMPANA_VIDA_TRES":
      return "Campaña Vida Tres";
    case "CAMPANA_NUEVA_MASVIDA":
      return "Campaña Nueva Masvida";
    case "CAMPANA_ESENCIAL":
      return "Campaña Esencial";
    case "CAMPANA_EXPERTO_EN_SALUD":
      return "Campaña Experto en Salud";
    case "SENDPULSE":
      return "SendPulse";
    default:
      return "—";
  }
}

function resolveAssignedExecutiveLabel(client: UserRecord): string {
  return formatPersonDisplayName(client.assignedExecutiveName);
}

function clientSortValue(
  client: UserRecord,
  key: ClientsSortKey,
): string | number {
  switch (key) {
    case "cliente":
      return client.fullName?.trim() || "";
    case "estado":
      return CLIENT_PIPELINE_STATUS_LABELS[client.pipelineStatus ?? "NUEVO"];
    case "zoom": {
      const confirmation = client.confirmationCallAt
        ? new Date(client.confirmationCallAt).getTime()
        : Number.POSITIVE_INFINITY;
      const nextCall = client.nextCallAt
        ? new Date(client.nextCallAt).getTime()
        : Number.POSITIVE_INFINITY;
      return Math.min(confirmation, nextCall);
    }
    case "origen": {
      const origin = client.clientOrigin ?? "MANUAL";
      if (origin === "FORMULARIO_WEB" && client.webFormSource?.trim()) {
        return client.webFormSource.trim();
      }
      return CLIENT_ORIGIN_LABELS[origin] ?? origin;
    }
    case "plan":
      return (
        client.advisedPlan?.planName?.trim() ||
        client.requestedPlan?.planName?.trim() ||
        ""
      );
    case "contacto":
      return client.email?.trim() || client.phone?.trim() || "";
    case "rut":
      return client.rut?.trim() || "";
    case "registroPor":
      return resolveRegisteredByLabel(client);
    case "ejecutivo":
      return resolveAssignedExecutiveLabel(client);
    case "registro":
      return new Date(client.createdAt).getTime() || 0;
    default:
      return "";
  }
}

export function ExecutiveClientsPanel({
  session,
  onNotify,
}: ExecutiveClientsPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams() ?? new URLSearchParams();
  const queryClient = useQueryClient();
  const { user, executiveKind } = session;
  const isAdmin = session.capabilities.adminPanel;
  const clientsQuery = useExecutiveClientsQuery();
  const canBrowseAllClients = isAdmin;
  // Admin, Ejecutivo Zoom y Ejecutivo Isapres Premium pueden reasignar clientes.
  const canReassignClients =
    isAdmin || canManageClientPortfolioAsExecutive(executiveKind);
  const executivesQuery = useExecutiveAccountsQuery({
    enabled: canReassignClients,
  });

  const detailClientId =
    searchParams.get(STAFF_CLIENT_ID_QUERY)?.trim() || null;
  const detailExecutiveId =
    searchParams.get(STAFF_EXECUTIVE_ID_QUERY)?.trim() || null;

  const clients = clientsQuery.data;
  const executives = useMemo(() => executivesQuery.data ?? [], [executivesQuery.data]);
  const loading =
    (clientsQuery.isLoading && !clients) ||
    (canReassignClients && executivesQuery.isLoading && !executivesQuery.data);
  const isFetching = clientsQuery.isFetching || executivesQuery.isFetching;

  const [search, setSearch] = useState("");
  const [clientPage, setClientPage] = useState({ key: "", page: 1 });
  const [preferences, setPreferences] = useState(() => readClientListPreferences(user.id));
  const {
    segment, viewMode, boardFilter, sortKey, sortDirection,
    gestionFilters, executiveFilterIds, originFilters, statusFilters,
  } = preferences;
  /** Panel de filtros colapsable en vista < lg. */
  const [filtersPanelOpen, setFiltersPanelOpen] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [distributing, setDistributing] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [pendingExecutiveByClientId, setPendingExecutiveByClientId] = useState<
    Record<string, string>
  >({});
  const [distributeConfirmOpen, setDistributeConfirmOpen] = useState(false);

  const isBoard = viewMode === "board";
  const isWorkingBoard = isBoard && boardFilter === "EN_CURSO";
  const boardQuotationsQuery = useClientBoardQuotationsQuery(user?.id, isWorkingBoard && !detailClientId);
  const boardLoading = isWorkingBoard && boardQuotationsQuery.isLoading;
  const boardQuotations = useMemo(() => new Map(
    (boardQuotationsQuery.data ?? []).map((quotation) => [quotation.clientId, quotation]),
  ), [boardQuotationsQuery.data]);

  function updatePreferences(changes: Partial<ClientListPreferences>) {
    const next = { ...preferences, ...changes };
    setPreferences(next);
    saveClientListPreferences(user.id, next);
  }

  function openClientFicha(clientId: string, executiveId?: string) {
    openStaffClient(
      staffClientHref(clientId, {
        executiveId: executiveId ?? detailExecutiveId ?? undefined,
      }),
      "clientes",
    );
  }

  function closeClientFicha() {
    if (detailClientId && returnToStaffClientOrigin(detailClientId)) return;
    if (detailExecutiveId) {
      router.replace(staffExecutiveHref(detailExecutiveId), { scroll: false });
      return;
    }
    router.replace(staffSectionHref("clientes"), { scroll: false });
  }

  function closeExecutiveFicha() {
    router.replace(staffSectionHref("clientes"), { scroll: false });
  }

  useEffect(() => {
    if (clientsQuery.isError) {
      onNotify(
        clientsQuery.error instanceof Error
          ? clientsQuery.error.message
          : "No se pudieron cargar los clientes.",
        "error",
      );
    }
  }, [clientsQuery.isError, clientsQuery.error, onNotify]);

  const segmentedClients = useMemo(() => {
    const rows = clients ?? [];
    if (isAdmin || !user.id) return rows;
    if (segment === "derivados") {
      return rows.filter((client) =>
        isTrackingOnlyForExecutive(client, user.id),
      );
    }
    if (segment === "devueltos") {
      return rows.filter((client) =>
        isReturnedClientForExecutive(client, user.id),
      );
    }
    // Mi cartera: asignados activos, sin contar devoluciones (van a Devueltos).
    return rows.filter(
      (client) =>
        client.assignedExecutiveId === user.id &&
        !isReturnedClientForExecutive(client, user.id),
    );
  }, [clients, isAdmin, segment, user.id]);

  const derivadosCount = useMemo(() => {
    if (isAdmin || !user.id) return 0;
    return (clients ?? []).filter((client) =>
      isTrackingOnlyForExecutive(client, user.id),
    ).length;
  }, [clients, isAdmin, user.id]);

  const devueltosCount = useMemo(() => {
    if (isAdmin || !user.id) return 0;
    return (clients ?? []).filter((client) =>
      isReturnedClientForExecutive(client, user.id),
    ).length;
  }, [clients, isAdmin, user.id]);

  const showExecutiveFilter = canBrowseAllClients;

  const sortedExecutives = useMemo(() => {
    if (isAdmin) {
      return [...executives].sort((left, right) =>
        formatPersonDisplayName(left.fullName).localeCompare(
          formatPersonDisplayName(right.fullName),
          "es",
          { sensitivity: "base" },
        ),
      );
    }

    const byId = new Map<string, { id: string; fullName: string }>();
    for (const client of clients ?? []) {
      const id = client.assignedExecutiveId?.trim();
      if (!id || byId.has(id)) continue;
      byId.set(id, {
        id,
        fullName:
          client.assignedExecutiveName?.trim() ||
          "Ejecutivo sin nombre",
      });
    }
    return [...byId.values()].sort((left, right) =>
      formatPersonDisplayName(left.fullName).localeCompare(
        formatPersonDisplayName(right.fullName),
        "es",
        { sensitivity: "base" },
      ),
    );
  }, [clients, executives, isAdmin]);

  const displayedStatusFilters = useMemo(() =>
    isWorkingBoard ? statusFilters.filter(isClientBoardWorkStatus) : statusFilters,
  [isWorkingBoard, statusFilters]);

  const filteredClients = useMemo(() => filterClientList(
    isWorkingBoard ? segmentedClients.filter((client) => isClientBoardWorkStatus(client.pipelineStatus)) : segmentedClients,
    {
      search,
      statuses: isBoard && boardFilter !== "EN_CURSO" ? [boardFilter] : displayedStatusFilters,
      executiveIds: executiveFilterIds,
      gestion: gestionFilters,
      filterExecutives: showExecutiveFilter,
      origins: originFilters,
    },
  ), [segmentedClients, search, displayedStatusFilters, executiveFilterIds, gestionFilters, showExecutiveFilter, originFilters, isBoard, isWorkingBoard, boardFilter]);

  const statusFilterOptions = CLIENT_PIPELINE_STATUS_OPTIONS.filter((status) => !isWorkingBoard || isClientBoardWorkStatus(status)).map(value => ({
    value, label: CLIENT_PIPELINE_STATUS_LABELS[value],
  }));
  const executiveFilterOptions = [
    { value: "__unassigned__", label: "Sin asignar" },
    ...sortedExecutives.map(executive => ({ value: executive.id,
      label: formatPersonDisplayName(executive.fullName) })),
  ];
  const statusFilterLabel = displayedStatusFilters.length === 0 ? (isWorkingBoard ? "Estados: en curso" : "Estados: sin pausa") :
    displayedStatusFilters.length === 1 ? `Estado: ${CLIENT_PIPELINE_STATUS_LABELS[displayedStatusFilters[0]]}` :
    `Estados (${displayedStatusFilters.length})`;
  const executiveFilterLabel = executiveFilterIds.length === 0 ? "Ejecutivos: todos" :
    executiveFilterIds.length === 1 ? executiveFilterOptions.find(option => option.value === executiveFilterIds[0])?.label ?? "Ejecutivo seleccionado" :
    `Ejecutivos: ${executiveFilterIds.length} seleccionados`;

  const originFilterLabel = originFilters.length === 0 ? "Origen: todos" :
    originFilters.length === 1 ? `Origen: ${CLIENT_ORIGIN_FILTER_OPTIONS.find(option => option.value === originFilters[0])?.label ?? originFilters[0]}` :
    `Orígenes: ${originFilters.length} seleccionados`;

  const gestionFilterIsDefault = useMemo(
    () =>
      gestionFilters.length === DEFAULT_CLIENT_GESTION_FILTERS.length &&
      DEFAULT_CLIENT_GESTION_FILTERS.every((value) =>
        gestionFilters.includes(value),
      ) &&
      !gestionFilters.includes("gestionadas"),
    [gestionFilters],
  );

  const gestionFilterLabel = useMemo(() => {
    if (gestionFilters.length === 0) return "Gestión: ninguna";
    if (gestionFilterIsDefault) return "Gestión: pendientes";
    if (gestionFilters.length === CLIENT_GESTION_FILTER_OPTIONS.length) {
      return "Gestión: todas";
    }
    const labels = CLIENT_GESTION_FILTER_OPTIONS.filter((option) =>
      gestionFilters.includes(option.value),
    ).map((option) => option.label);
    return `Gestión: ${labels.join(", ")}`;
  }, [gestionFilters, gestionFilterIsDefault]);

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (!isAdmin && segment !== "cartera") count += 1;
    if (!gestionFilterIsDefault) count += 1;
    if ((!isBoard || isWorkingBoard) && displayedStatusFilters.length) count += 1;
    if (originFilters.length) count += 1;
    if (showExecutiveFilter && executiveFilterIds.length) count += 1;
    if (
      (sortKey !== "registro" || sortDirection !== "desc")
    ) {
      count += 1;
    }
    return count;
  }, [
    isAdmin,
    segment,
    gestionFilterIsDefault,
    originFilters,
    displayedStatusFilters,
    isBoard,
    isWorkingBoard,
    showExecutiveFilter,
    executiveFilterIds,
    sortKey,
    sortDirection,
  ]);

  const sortedClients = useMemo(() => {
    const rows = [...filteredClients];

    rows.sort((left, right) => {
      const a = clientSortValue(left, sortKey);
      const b = clientSortValue(right, sortKey);

      const comparison = compareClientListValues(a, b, sortDirection);
      return comparison || compareText(left.fullName, right.fullName);
    });

    return rows;
  }, [filteredClients, sortKey, sortDirection]);

  const executiveId = user?.id ?? null;
  const overdueBoardClientIds = useMemo(() => {
    if (!isWorkingBoard) return new Set<string>();
    const { items } = countExecutiveAgendaStats({ clients: sortedClients, executiveId, isAdmin });
    return new Set(items.overdue.map((item) => item.clientId));
  }, [isWorkingBoard, sortedClients, executiveId, isAdmin]);

  // Filtra y ordena la cartera completa, pero limita el DOM al tamaño de página.
  const pageSize = 50;
  const pageKey = JSON.stringify([
    search, segment, gestionFilters, executiveFilterIds, statusFilters, originFilters,
    sortKey, sortDirection,
  ]);
  const pageCount = Math.max(1, Math.ceil(sortedClients.length / pageSize));
  const currentPage = clientPage.key === pageKey
    ? Math.min(clientPage.page, pageCount)
    : 1;
  const pageStart = (currentPage - 1) * pageSize;
  const pagedClients = sortedClients.slice(pageStart, pageStart + pageSize);

  function toggleSort(nextKey: ClientsSortKey) {
    if (sortKey === nextKey) {
      updatePreferences({ sortDirection: sortDirection === "asc" ? "desc" : "asc" });
      return;
    }
    updatePreferences({ sortKey: nextKey, sortDirection: nextKey === "registro" ? "desc" : "asc" });
  }

  function sortProps(key: ClientsSortKey) {
    return {
      sortable: true as const,
      sortDirection: sortKey === key ? sortDirection : null,
      onSort: () => toggleSort(key),
    };
  }

  const unassignedCount = useMemo(
    () =>
      (clients ?? []).filter((client) => !client.assignedExecutiveId).length,
    [clients],
  );

  if (detailClientId) {
    return (
      <ExecutiveClientDetailView
        clientId={detailClientId}
        onBack={closeClientFicha}
        onNotify={onNotify}
      />
    );
  }

  if (detailExecutiveId) {
    return (
      <ExecutiveAccountDetailView
        executiveId={detailExecutiveId}
        onBack={closeExecutiveFicha}
        onOpenClient={(clientId) =>
          openClientFicha(clientId, detailExecutiveId)
        }
      />
    );
  }

  async function handleRefresh() {
    await Promise.all([
      clientsQuery.refetch(),
      isAdmin ? executivesQuery.refetch() : Promise.resolve(),
      isWorkingBoard ? boardQuotationsQuery.refetch() : Promise.resolve(),
    ]);
  }

  async function handleAssignExecutive(
    client: UserRecord,
    executiveAccountId: string | null,
  ) {
    setSavingId(client.id);
    try {
      const updated = await assignClientToExecutive(
        client.id,
        executiveAccountId,
      );
      upsertExecutiveClientCache(queryClient, updated);
      void invalidateExecutiveClients(queryClient);
      setPendingExecutiveByClientId((current) => {
        const next = { ...current };
        delete next[client.id];
        return next;
      });
      onNotify(
        executiveAccountId
          ? `Cliente asignado a ${updated.assignedExecutiveName ?? "ejecutivo"}.`
          : "Cliente sin ejecutivo asignado.",
      );
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : "No se pudo asignar el ejecutivo.",
        "error",
      );
    } finally {
      setSavingId(null);
    }
  }

  function handlePendingExecutiveChange(
    clientId: string,
    executiveAccountId: string,
  ) {
    setPendingExecutiveByClientId((current) => ({
      ...current,
      [clientId]: executiveAccountId,
    }));
  }

  function cancelPendingExecutiveChange(clientId: string) {
    setPendingExecutiveByClientId((current) => {
      const next = { ...current };
      delete next[clientId];
      return next;
    });
  }

  function resolveExecutiveLabel(executiveAccountId: string): string {
    if (!executiveAccountId) return "Sin asignar";
    const executive = executives.find((row) => row.id === executiveAccountId);
    if (!executive) return "la cuenta seleccionada";
    return formatPersonDisplayName(executive.fullName);
  }

  async function handleDistributeUnassigned() {
    if (!AUTOMATIC_CLIENT_ASSIGNMENT_ENABLED) return;
    setDistributing(true);
    try {
      const result = await distributeUnassignedClients();
      onNotify(result.message, result.assigned > 0 ? "success" : "error");
      setDistributeConfirmOpen(false);
      await invalidateExecutiveClients(queryClient);
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : "No se pudieron asignar los clientes pendientes.",
        "error",
      );
    } finally {
      setDistributing(false);
    }
  }

  function renderPagination(location: string) {
    return (
      <nav aria-label={`Paginación ${location} de clientes`}
        className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span aria-live="polite">
          Mostrando {sortedClients.length ? pageStart + 1 : 0}–{Math.min(pageStart + pageSize, sortedClients.length)} de {sortedClients.length} clientes
          {sortedClients.length !== segmentedClients.length ? ` (${segmentedClients.length} en la cartera)` : ""}.
        </span>
        {pageCount > 1 ? (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" disabled={currentPage === 1}
              onClick={() => setClientPage({ key: pageKey, page: currentPage - 1 })}>
              Anterior
            </Button>
            <span>Página {currentPage} de {pageCount}</span>
            <Button size="sm" variant="secondary" disabled={currentPage === pageCount}
              onClick={() => setClientPage({ key: pageKey, page: currentPage + 1 })}>
              Siguiente
            </Button>
          </div>
        ) : null}
      </nav>
    );
  }
  function renderPortfolioCard(client: UserRecord, disclosure?: ClientPortfolioCardProps["disclosure"]) {
    return (
      <ClientPortfolioCard
        key={client.id}
        client={client}
        isAdmin={isAdmin}
        canReassign={canReassignClients}
        isTrackingOnly={Boolean(!isAdmin && user?.id && isTrackingOnlyForExecutive(client, user.id))}
        registeredByLabel={resolveRegisteredByLabel(client)}
        assignedLabel={resolveAssignedExecutiveLabel(client)}
        assignControl={canReassignClients && (!disclosure || disclosure.expanded) ? renderExecutiveAssign(client) : undefined}
        onOpenFicha={() => openClientFicha(client.id)}
        hasOverdueManagement={overdueBoardClientIds.has(client.id)}
        disclosure={disclosure}
      />
    );
  }

  function renderExecutiveAssign(client: UserRecord) {
    const currentExecutiveId = client.assignedExecutiveId ?? "";
    const selectedExecutiveId =
      pendingExecutiveByClientId[client.id] ?? currentExecutiveId;
    const hasPendingChange = selectedExecutiveId !== currentExecutiveId;

    return (
      <div className="space-y-2">
        <select
          value={selectedExecutiveId}
          disabled={savingId === client.id}
          onChange={(event) => {
            handlePendingExecutiveChange(client.id, event.target.value);
          }}
          className={joinClasses(
            "h-8 w-full min-w-[8.5rem] max-w-[10rem] rounded-lg px-2 text-xs",
            ui.input,
            hasPendingChange ? "ring-2 ring-primary/25" : "",
          )}
          aria-label={`Asignar ejecutivo a ${client.fullName}`}
        >
          <option value="">Sin asignar</option>
          {executives.map((executive) => (
            <option key={executive.id} value={executive.id}>
              {formatPersonDisplayName(executive.fullName)}
            </option>
          ))}
        </select>

        {hasPendingChange ? (
          <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
            <p className="text-[11px] leading-snug text-muted">
              {selectedExecutiveId
                ? `¿Confirmas asignar a ${client.fullName} a ${resolveExecutiveLabel(selectedExecutiveId)}?`
                : `¿Confirmas dejar a ${client.fullName} sin ejecutivo asignado?`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="primary"
                disabled={savingId === client.id}
                onClick={() => {
                  void handleAssignExecutive(
                    client,
                    selectedExecutiveId || null,
                  );
                }}
              >
                Confirmar
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={savingId === client.id}
                onClick={() => cancelPendingExecutiveChange(client.id)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  function renderClientActions(client: UserRecord, { compact = false } = {}) {
    if (compact) {
      return (
        <AdminRowActions className="!flex-nowrap justify-center gap-1.5">
          {client.phone ? (
            <a
              href={buildWhatsAppUrl(
                client.phone,
                buildClientWhatsAppMessage(client.fullName),
              )}
              target="_blank"
              rel="noopener noreferrer"
              title="WhatsApp"
              aria-label={`WhatsApp a ${client.fullName}`}
              className="inline-flex size-9 items-center justify-center rounded-xl bg-[#25D366]/12 text-[#1da851] transition hover:bg-[#25D366]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25D366]/35"
            >
              <IconWhatsApp className="size-4" />
            </a>
          ) : (
            <span
              title="Sin teléfono"
              aria-label="WhatsApp no disponible"
              className="inline-flex size-9 cursor-not-allowed items-center justify-center rounded-xl bg-zinc-100 opacity-40"
            >
              <IconWhatsApp className="size-4 text-[#25D366]" />
            </span>
          )}
          <button
            type="button"
            title="Ver ficha"
            aria-label={`Ver ficha de ${client.fullName}`}
            className="inline-flex size-9 items-center justify-center rounded-xl bg-[var(--dash-navy,#092558)] text-white shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
            onClick={() => openClientFicha(client.id)}
          >
            <IconEye className="size-4 text-white" />
          </button>
        </AdminRowActions>
      );
    }

    return (
      <AdminRowActions className="flex-nowrap">
        {client.phone ? (
          <a
            href={buildWhatsAppUrl(
              client.phone,
              buildClientWhatsAppMessage(client.fullName),
            )}
            target="_blank"
            rel="noopener noreferrer"
            title="WhatsApp"
            aria-label={`WhatsApp a ${client.fullName}`}
          >
            <Button size="sm" variant="whatsapp">
              <IconWhatsApp className="mr-1.5 size-3.5" />
              WhatsApp
            </Button>
          </a>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled
            title="Sin teléfono"
            aria-label="WhatsApp no disponible"
            className="opacity-50"
          >
            <IconWhatsApp className="mr-1.5 size-3.5" />
            WhatsApp
          </Button>
        )}
        <Button
          size="sm"
          variant="primary"
          title="Ver ficha"
          aria-label={`Ver ficha de ${client.fullName}`}
          onClick={() => openClientFicha(client.id)}
        >
          <IconEye className="mr-1.5 size-3.5" />
          Ver ficha
        </Button>
      </AdminRowActions>
    );
  }

  function renderClientIdentity(client: UserRecord) {
    return (
      <TableCellStack className="min-h-0 gap-1.5">
        <p className="truncate text-sm font-bold capitalize leading-tight text-primary-dark">
          {client.fullName}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          <ClientPipelineStatusBadge status={client.pipelineStatus} />
          {!isAdmin &&
          user?.id &&
          isTrackingOnlyForExecutive(client, user.id) ? (
            <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 ring-1 ring-amber-200">
              Derivado · seguimiento
            </span>
          ) : null}
        </div>
        {client.pipelineStatus === "PAUSADO" ? <p className="text-xs text-muted">Retomar: {formatAnnualityMonth(client.pauseUntilMonth ?? "")} · {client.pauseReason}</p> : null}
      </TableCellStack>
    );
  }

  function renderZoomSchedule(client: UserRecord) {
    if (client.pipelineStatus === "PAUSADO") return <span className="text-xs text-muted">Gestiones suspendidas hasta {formatAnnualityMonth(client.pauseUntilMonth ?? "")}</span>;
    const confirmationAt = formatNextCallAt(client.confirmationCallAt);
    const nextCallAt = formatNextCallAt(client.nextCallAt);

    if (!confirmationAt && !nextCallAt) {
      return <span className="text-xs text-muted">—</span>;
    }

    return (
      <TableCellStack className="min-h-0 gap-1">
        {confirmationAt ? (
          <TableScheduleChip
            icon={<IconCalendar className="size-2.5" />}
            label="Confirmación Zoom"
            value={confirmationAt}
            urgency={scheduleUrgencyForClient(
              client.confirmationCallAt,
              client.pipelineStatus,
            )}
          />
        ) : null}
        {nextCallAt ? (
          <TableScheduleChip
            icon={<IconClock className="size-2.5" />}
            label="Próximo llamado"
            value={nextCallAt}
            urgency={scheduleUrgencyForClient(
              client.nextCallAt,
              client.pipelineStatus,
            )}
          />
        ) : null}
      </TableCellStack>
    );
  }

  const viewButtonClass = joinClasses(
    touchTarget,
    "rounded-md px-0 transition sm:h-9 sm:min-h-9 sm:min-w-9 sm:px-2 lg:min-h-9 lg:min-w-7 lg:px-1 xl:min-w-9",
  );

  return (
    <AdminPanel>
      <div role="group" aria-label="Herramientas de clientes"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 max-[23rem]:grid-cols-1 lg:flex lg:rounded-xl lg:border lg:border-border lg:bg-white lg:p-2 lg:shadow-sm xl:p-3 min-[85rem]:gap-3">
        <h2 className="text-xl font-bold text-primary-dark xl:text-2xl">Clientes</h2>
        <div className="col-span-full flex min-w-0 flex-col gap-2 min-[23rem]:row-start-2 lg:flex-1 lg:flex-row lg:items-center lg:gap-1.5 min-[85rem]:gap-2">
          <div className="flex min-w-0 items-center gap-2 lg:w-[clamp(8rem,12vw,15rem)] lg:shrink-0">
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar cliente"
                title="Buscar por nombre, correo, teléfono o RUT"
                aria-label="Buscar clientes"
                className={joinClasses("pl-8 pr-1 sm:h-9 lg:text-xs xl:text-sm", ui.input)}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant={filtersPanelOpen || activeFiltersCount > 0 ? "primary" : "ghost"}
              onClick={() => setFiltersPanelOpen((open) => !open)}
              aria-expanded={filtersPanelOpen}
              aria-controls="clients-filters-panel"
              className={joinClasses(
                touchTarget,
                "relative shrink-0 px-3 sm:h-9 sm:min-h-9 lg:hidden",
              )}
            >
              <svg
                viewBox="0 0 24 24"
                className="mr-1.5 size-4 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden
              >
                <path
                  d="M4 7h16M4 12h10M4 17h16"
                  strokeLinecap="round"
                />
              </svg>
              Filtros
              {activeFiltersCount > 0 ? (
                <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/20 px-1 text-[11px] font-bold">
                  {activeFiltersCount}
                </span>
              ) : null}
            </Button>
          </div>
          <div
            id="clients-filters-panel"
            role="group"
            aria-label="Filtros de clientes"
            className={joinClasses(
              "min-w-0 grid-cols-1 items-center gap-2 text-sm sm:grid-cols-2 md:grid-cols-3 lg:text-xs xl:text-[13px] min-[85rem]:text-sm",
              filtersPanelOpen ? "grid rounded-xl border border-border bg-white p-3" : "hidden",
              "lg:flex lg:flex-1 lg:gap-1 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 xl:gap-1.5 min-[85rem]:gap-2",
            )}
          >
            {!isAdmin ? (
              <select
                aria-label="Cartera del ejecutivo"
                value={segment}
                onChange={(event) => updatePreferences({ segment: event.target.value as typeof segment })}
                className={joinClasses("h-11 w-full min-w-0 rounded-lg px-3 sm:h-9 lg:w-25 lg:px-1 min-[72rem]:w-28 min-[85rem]:w-32 min-[85rem]:px-2", ui.input)}
              >
                <option value="cartera">Mi cartera</option>
                <option value="derivados">
                  Derivados{derivadosCount > 0 ? ` (${derivadosCount})` : ""}
                </option>
                <option value="devueltos">
                  Devueltos{devueltosCount > 0 ? ` (${devueltosCount})` : ""}
                </option>
              </select>
            ) : null}
            {isBoard && (
              <div className="relative hidden shrink-0 lg:block">
                <select
                  aria-label="Filtro rápido del tablero"
                  value={boardFilter}
                  onChange={(event) => updatePreferences({ boardFilter: event.target.value as typeof boardFilter })}
                  className={joinClasses(
                    "h-9 cursor-pointer appearance-none rounded-lg border border-emerald-200 bg-emerald-100 pl-2 pr-6 font-medium text-emerald-950 focus-visible:ring-2 focus-visible:ring-emerald-500 min-[85rem]:pl-3 min-[85rem]:pr-7",
                    isWorkingBoard && "w-22 min-[85rem]:w-26",
                  )}
                >
                  {CLIENT_BOARD_QUICK_FILTERS.map(({ value, label }) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
                <ChevronDown aria-hidden className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-emerald-950" />
              </div>
            )}
            <ClientFilterMultiselect
              label="Filtrar por gestión"
              summary={gestionFilterLabel}
              compactSummary={gestionFilterIsDefault ? "Pendientes" : `Gestión (${gestionFilters.length})`}
              options={CLIENT_GESTION_FILTER_OPTIONS}
              selected={gestionFilters}
              onChange={(values) => updatePreferences({ gestionFilters: values })}
              resetValues={DEFAULT_CLIENT_GESTION_FILTERS}
              resetLabel="Solo pendientes"
            />
            <ClientFilterMultiselect
              label="Filtrar por origen"
              summary={originFilterLabel}
              compactSummary={originFilters.length ? `Origen (${originFilters.length})` : "Origen"}
              options={CLIENT_ORIGIN_FILTER_OPTIONS}
              selected={originFilters}
              onChange={(values) => {
                updatePreferences({ originFilters: values });
                setClientPage({ key: "", page: 1 });
              }}
              resetValues={[]}
              resetLabel="Todos los orígenes"
              hint="Sin selección: todos los orígenes."
            />
            {!isBoard || isWorkingBoard ? (
              <ClientFilterMultiselect
                label="Filtrar por estados"
                summary={statusFilterLabel}
                compactSummary={displayedStatusFilters.length ? `Estados (${displayedStatusFilters.length})` : "Estados"}
                options={statusFilterOptions}
                selected={displayedStatusFilters}
                onChange={(values) => updatePreferences({
                  statusFilters: isWorkingBoard
                    ? [...statusFilters.filter((status) => !isClientBoardWorkStatus(status)), ...values]
                    : values,
                })}
                resetValues={[]}
                hint={isWorkingBoard ? "Sin selección: todos los estados en curso." : "Sin selección: todos excepto En pausa."}
              />
            ) : null}
            {showExecutiveFilter ? (
              <ClientFilterMultiselect
                label="Filtrar por ejecutivos"
                summary={executiveFilterLabel}
                compactSummary={executiveFilterIds.length ? `Ejecutivos (${executiveFilterIds.length})` : "Ejecutivos"}
                options={executiveFilterOptions}
                selected={executiveFilterIds}
                onChange={(values) => updatePreferences({ executiveFilterIds: values })}
                resetValues={[]}
                resetLabel="Todos los ejecutivos"
                hint="Sin selección: todos los ejecutivos."
              />
            ) : null}
            <div className="flex min-w-0 items-center rounded-lg border border-border bg-white sm:col-span-2 md:col-span-1 lg:shrink-0">
              <select
                id="clients-sort-key"
                aria-label="Ordenar por"
                title={`Ordenar por ${CLIENTS_SORT_OPTIONS.find(option => option.key === sortKey)?.label}`}
                value={sortKey}
                onChange={(event) => {
                  const nextKey = event.target.value as ClientsSortKey;
                  updatePreferences({ sortKey: nextKey, sortDirection: nextKey === "registro" ? "desc" : "asc" });
                }}
                className="h-11 min-w-0 flex-1 cursor-pointer rounded-l-lg px-3 focus-visible:ring-2 focus-visible:ring-primary/30 sm:h-8.5 lg:field-sizing-content lg:appearance-none lg:pl-2 lg:pr-0 min-[85rem]:pl-3"
              >
                {CLIENTS_SORT_OPTIONS.filter(
                  (option) => isAdmin || !option.adminOnly,
                ).map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.key === "registro" ? "Fecha" : option.label}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => updatePreferences({ sortDirection: sortDirection === "asc" ? "desc" : "asc" })}
                className="size-11 shrink-0 px-0! sm:size-8.5 lg:w-7 xl:w-8.5"
                aria-label={sortDirection === "asc" ? "Orden ascendente" : "Orden descendente"}
                title={sortDirection === "asc" ? "Ascendente" : "Descendente"}
              >
                {sortDirection === "asc" ? (
                  <ArrowUp aria-hidden="true" className="size-4" />
                ) : (
                  <ArrowDown aria-hidden="true" className="size-4" />
                )}
              </Button>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-1 max-[23rem]:justify-between min-[23rem]:col-start-2 min-[23rem]:row-start-1 xl:gap-2">
          <div
            className={joinClasses(
              "inline-flex shrink-0 rounded-lg bg-white p-0.5 lg:h-9 lg:items-center lg:p-0",
              ui.borderHairline,
            )}
            role="group"
            aria-label="Vista de clientes"
          >
            <button
              type="button"
              onClick={() => updatePreferences({ viewMode: "table" })}
              aria-pressed={viewMode === "table"}
              aria-label="Vista de tabla"
              title="Vista de tabla"
              className={joinClasses(
                viewButtonClass,
                viewMode === "table"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <IconLayoutTable className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => updatePreferences({ viewMode: "cards" })}
              aria-pressed={viewMode === "cards"}
              aria-label="Vista de cuadros"
              title="Vista de cuadros"
              className={joinClasses(
                viewButtonClass,
                viewMode === "cards"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <IconLayoutCards className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => updatePreferences({ viewMode: "board" })}
              aria-pressed={viewMode === "board"}
              aria-label="Vista de tablero"
              title="Vista de tablero"
              className={joinClasses(
                viewButtonClass,
                viewMode === "board"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <Columns3 className="size-4" />
            </button>
          </div>
          <AdminRefreshButton
            iconOnly
            loading={(isFetching || (isWorkingBoard && boardQuotationsQuery.isFetching)) && !loading && !boardLoading}
            onClick={() => void handleRefresh()}
          />
          <Button
            size="sm"
            variant="success"
            onClick={() => setCreateModalOpen(true)}
            aria-label="Agregar cliente"
            title="Agregar cliente"
            className={joinClasses(
              touchTarget,
              "px-0! sm:h-9 sm:min-h-9 sm:min-w-9 lg:min-h-9 lg:min-w-9 min-[72rem]:gap-1 min-[72rem]:px-2.5!",
            )}
          >
            <Plus aria-hidden className="size-4" />
            <span className="hidden min-[72rem]:inline">Cliente</span>
          </Button>
          {AUTOMATIC_CLIENT_ASSIGNMENT_ENABLED && isAdmin && unassignedCount > 0 ? (
            <Button
              size="sm"
              variant="danger"
              disabled={distributing}
              onClick={() => setDistributeConfirmOpen(true)}
              aria-label={
                distributing
                  ? "Asignando pendientes"
                  : `Asignar pendientes (${unassignedCount})`
              }
              title={
                distributing
                  ? "Asignando…"
                  : `Asignar pendientes (${unassignedCount})`
              }
              className={joinClasses(
                touchTarget,
                "relative border-rose-300 !bg-rose-600 px-0 !text-white shadow-sm hover:!bg-rose-500 active:scale-[0.98] sm:h-9 sm:min-h-9 sm:min-w-9 min-[1440px]:min-w-0 min-[1440px]:px-3",
              )}
            >
              <IconUsers className="size-4 min-[1440px]:mr-1.5" />
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-900 px-1 text-[10px] font-bold text-white min-[1440px]:hidden">
                {unassignedCount}
              </span>
              <span className="hidden min-[1440px]:inline">
                {distributing
                  ? "Asignando…"
                  : `Asignar pendientes (${unassignedCount})`}
              </span>
            </Button>
          ) : null}
        </div>
        {isBoard ? (
          <div role="group" aria-label="Filtros rápidos del tablero" className="col-span-full grid grid-cols-2 items-center gap-1.5 min-[440px]:flex lg:hidden">
            {CLIENT_BOARD_QUICK_FILTERS.map(({ value, label }) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={boardFilter === value ? "primary" : "ghost"}
                aria-pressed={boardFilter === value}
                onClick={() => updatePreferences({ boardFilter: value })}
              >
                {label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {!loading && viewMode !== "board" && sortedClients.length > pageSize ? renderPagination("superior") : null}

      {isWorkingBoard && boardQuotationsQuery.isError ? (
        <p role="status" className="text-sm text-muted">No se pudieron cargar las cotizaciones del tablero. Pulsa Actualizar para reintentar.</p>
      ) : null}

      <AdminTableCard
        loading={loading || boardLoading}
        empty={!isBoard && !loading && sortedClients.length === 0}
        emptyTitle={
          segmentedClients.length > 0 ? "Sin resultados con estos filtros" : segment === "derivados"
            ? "Sin clientes derivados"
            : segment === "devueltos"
              ? "Sin clientes devueltos"
              : "Aún no tienes clientes"
        }
        emptyDescription={
          segmentedClients.length > 0 ? "Prueba con otros estados, gestiones o ejecutivos, o modifica la búsqueda." : segment === "derivados"
            ? "Cuando redirijas un cliente a otro ejecutivo, quedará aquí en seguimiento hasta el cierre."
            : segment === "devueltos"
              ? "Aquí verás clientes que otro ejecutivo te devolvió (por ejemplo Premium → Zoom o Isapres → Premium)."
              : isAdmin
                ? "Los clientes aparecerán cuando soliciten cotizaciones o cuando un ejecutivo los registre manualmente."
                : "Agrega clientes que captaste por tu cuenta o solicita una asignación manual de cartera."
        }
        loadingMessage="Cargando clientes…"
        footer={viewMode === "board" ? undefined : renderPagination("inferior")}
        contentLayout={viewMode === "table" ? "scroll" : "stack"}
        framed={viewMode === "table"}
        className={
          viewMode === "table" ? "premium-clients-table-card" : undefined
        }
      >
        {viewMode === "table" ? (
          <AdminTable
            minWidth={isAdmin ? "72rem" : "70rem"}
            className="premium-clients-table"
          >
            <AdminTableHead>
              <tr>
                <AdminTableHeaderCell {...sortProps("cliente")}>
                  Cliente
                </AdminTableHeaderCell>
                <AdminTableHeaderCell {...sortProps("zoom")}>
                  Zoom
                </AdminTableHeaderCell>
                <AdminTableHeaderCell {...sortProps("origen")}>
                  Origen
                </AdminTableHeaderCell>
                <AdminTableHeaderCell {...sortProps("plan")}>
                  Plan
                </AdminTableHeaderCell>
                <AdminTableHeaderCell {...sortProps("contacto")}>
                  Contacto
                </AdminTableHeaderCell>
                <AdminTableHeaderCell {...sortProps("rut")}>
                  RUT
                </AdminTableHeaderCell>
                <AdminTableHeaderCell {...sortProps("registroPor")}>
                  Registró
                </AdminTableHeaderCell>
                <AdminTableHeaderCell {...sortProps("ejecutivo")}>
                  Asignado
                </AdminTableHeaderCell>
                <AdminTableHeaderCell {...sortProps("registro")}>
                  Registro
                </AdminTableHeaderCell>
                <AdminTableHeaderCell align="center" className="w-[1%]">
                  Acciones
                </AdminTableHeaderCell>
              </tr>
            </AdminTableHead>
            <AdminTableBody>
              {pagedClients.map((client) => (
                <AdminTableRow key={client.id} className="hover:bg-transparent">
                  <AdminTableCell
                    valign="top"
                    className="max-w-[12rem] min-w-[10.5rem] py-3.5"
                  >
                    <div className="min-w-0">
                      {renderClientIdentity(client)}
                    </div>
                  </AdminTableCell>
                  <AdminTableCell
                    valign="top"
                    className="max-w-[11.5rem] min-w-[10rem] py-3.5"
                  >
                    {renderZoomSchedule(client)}
                  </AdminTableCell>
                  <AdminTableCell
                    valign="top"
                    className="max-w-[7.5rem] min-w-[6.5rem] py-3.5"
                  >
                    <div className="min-w-0 overflow-hidden">
                      <ClientOriginBadge
                        origin={client.clientOrigin}
                        cotizadorSource={client.cotizadorSource}
                        webFormSource={client.webFormSource}
                        sendpulseBotPhone={client.sendpulseBotPhone}
                      />
                    </div>
                  </AdminTableCell>
                  <AdminTableCell
                    valign="top"
                    className="max-w-[9rem] min-w-[7.5rem] py-3.5"
                  >
                    <div className="min-w-0 overflow-hidden">
                      <ClientPlanSummary
                        requestedPlan={client.requestedPlan}
                        advisedPlan={client.advisedPlan}
                        assignedPlans={client.assignedPlans}
                        compact
                      />
                    </div>
                  </AdminTableCell>
                  <AdminTableCell
                    valign="top"
                    className="max-w-[10rem] min-w-[8rem] py-3.5"
                  >
                    <TableCellStack className="min-h-0 gap-1.5">
                      <p className="flex min-w-0 items-center gap-1.5 text-xs leading-tight text-foreground sm:text-sm">
                        <IconMail className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate font-medium">
                          {client.email}
                        </span>
                      </p>
                      <p className="flex min-w-0 items-center gap-1.5 text-[11px] leading-tight text-muted sm:text-xs">
                        <IconPhone className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate">
                          {client.phone ?? "Sin teléfono"}
                        </span>
                      </p>
                    </TableCellStack>
                  </AdminTableCell>
                  <AdminTableCell
                    valign="top"
                    className="min-w-[6rem] whitespace-nowrap py-3.5"
                  >
                    <ClientRutCell rut={client.rut} />
                  </AdminTableCell>
                  <AdminTableCell
                    valign="top"
                    className="max-w-[7rem] min-w-[6rem] py-3.5"
                  >
                    <span className="block truncate text-xs font-semibold uppercase text-primary-dark sm:text-sm">
                      {resolveRegisteredByLabel(client)}
                    </span>
                  </AdminTableCell>
                  <AdminTableCell
                    valign="top"
                    className="max-w-[9.5rem] min-w-[8rem] py-3.5"
                  >
                    {canReassignClients ? (
                      <TableCellStack className="min-h-0 gap-1.5">
                        <p className="truncate text-xs font-semibold text-primary-dark sm:text-sm">
                          {resolveAssignedExecutiveLabel(client)}
                        </p>
                        {renderExecutiveAssign(client)}
                      </TableCellStack>
                    ) : (
                      <span className="block truncate text-xs font-semibold text-primary-dark sm:text-sm">
                        {resolveAssignedExecutiveLabel(client)}
                      </span>
                    )}
                  </AdminTableCell>
                  <AdminTableCell
                    valign="top"
                    className="w-[1%] whitespace-nowrap py-3.5"
                  >
                    <RegistroDateTime value={client.createdAt} />
                  </AdminTableCell>
                  <AdminTableCell
                    align="center"
                    valign="middle"
                    className="w-[1%] whitespace-nowrap px-1.5 py-3.5 sm:px-2"
                  >
                    {renderClientActions(client, { compact: true })}
                  </AdminTableCell>
                </AdminTableRow>
              ))}
            </AdminTableBody>
          </AdminTable>
        ) : viewMode === "board" ? (
          <ClientStatusBoard
            key={user?.id}
            clients={sortedClients}
            filter={boardFilter}
            quotations={boardQuotations}
            viewerId={user?.id}
            filterKey={JSON.stringify([pageKey, boardFilter])}
            renderCard={renderPortfolioCard}
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {pagedClients.map((client) => renderPortfolioCard(client))}
          </div>
        )}
      </AdminTableCard>

      <AdminFormModal
        open={AUTOMATIC_CLIENT_ASSIGNMENT_ENABLED && distributeConfirmOpen}
        title="Asignar clientes pendientes"
        description={`¿Confirmas asignar automáticamente ${unassignedCount} cliente${unassignedCount === 1 ? "" : "s"} sin ejecutivo (round-robin)?`}
        onClose={() => setDistributeConfirmOpen(false)}
        size="md"
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="ghost"
            disabled={distributing}
            onClick={() => setDistributeConfirmOpen(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={distributing}
            onClick={() => void handleDistributeUnassigned()}
          >
            {distributing ? "Asignando…" : "Confirmar"}
          </Button>
        </div>
      </AdminFormModal>

      <CreateClientModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreated={(created) => {
          upsertExecutiveClientCache(queryClient, created);
          void invalidateExecutiveClients(queryClient);
          openClientFicha(created.id);
        }}
        onNotify={onNotify}
      />
    </AdminPanel>
  );
}
