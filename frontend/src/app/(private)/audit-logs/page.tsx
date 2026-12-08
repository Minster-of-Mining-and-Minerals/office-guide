"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { Download, RefreshCw, Search, Settings2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type AuditLabel, useAuditLocale } from "@/i18n/audit";
import { type AuditFilters, type ExportFormat, useCreateAuditExportMutation, useGetAuditAccessQuery } from "@/redux/api/auditLogApi";
import { AuditDrawer } from "./AuditDrawer";
import { Alerts, AuditSettings, ExportHistory, Overview } from "./AuditPanels";
import { AuditError, AuditLoading, AuditTable, optionalColumns } from "./AuditTable";

const tabs = [
  ["overview", "Overview", null], ["logs", "All audit logs", null],
  ["security", "Security events", "audit:view_security"], ["data", "Data changes", null],
  ["users", "User activity", null], ["alerts", "Security alerts", "audit:view_security"],
  ["exports", "Export history", "audit:export"], ["settings", "Audit settings", null],
] as const;
const filterFields: [string, AuditLabel, options?: readonly string[]][] = [
  ["actor", "User ID"], ["role", "Role"], ["department", "Department"], ["organization", "Organization"],
  ["module", "Module", ["authentication", "access", "users", "floors", "offices", "announcements", "settings", "audit", "system"]],
  ["action", "Action"], ["resource", "Resource type"], ["record", "Resource ID"],
  ["status", "Status", ["SUCCESS", "FAILED", "DENIED"]], ["severity", "Severity", ["INFO", "WARNING", "HIGH", "CRITICAL"]],
  ["ip", "IP address"], ["source", "Source", ["web", "api", "database", "worker"]],
  ["event", "Event ID"], ["request", "Request ID"],
];
const filterLabels = Object.fromEntries(filterFields.map(([key, label]) => [key, label]));
const presets = [["0", "Today"], ["1", "Yesterday"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]] as const;
const selectStyle = "h-9 rounded-md border border-admin-border-strong bg-admin-raise px-2 text-sm text-admin-text";

interface Preferences {
  filters: AuditFilters;
  compact: boolean;
  visible: string[];
  limit: number;
  saved: Record<string, AuditFilters>;
}

function range(preset: string): AuditFilters {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = new Date(today);
  const start = new Date(today);
  if (preset === "1") start.setDate(start.getDate() - 1);
  else {
    end.setDate(end.getDate() + 1);
    start.setDate(start.getDate() - Math.max(0, Number(preset) - 1));
  }
  return { from: start.toISOString(), to: end.toISOString() };
}

function dateInput(value: string | undefined, exclusive = false) {
  if (!value) return "";
  const date = new Date(value);
  if (exclusive) date.setDate(date.getDate() - 1);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function dateValue(value: string, end = false) {
  if (!value) return "";
  const day = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(day.getTime())) return "";
  if (end) day.setDate(day.getDate() + 1);
  return day.toISOString();
}

function readPreferences(key: string): Preferences {
  const defaults = { filters: range("7"), compact: true, visible: [], limit: 25, saved: {} };
  try {
    const record = JSON.parse(localStorage.getItem(key) || "null");
    return record && record.filters && Array.isArray(record.visible) && record.saved ?
      { ...defaults, ...record, visible: record.visible.filter((value: string) => Object.hasOwn(optionalColumns, value)) } : defaults;
  } catch { return defaults; }
}

function FilterToolbar({ preferences, sensitive, onChange, table }: {
  preferences: Preferences; sensitive: boolean; onChange: (next: Partial<Preferences>) => void; table: boolean;
}) {
  const { t, title } = useAuditLocale();
  const { filters, saved } = preferences;
  const [search, setSearch] = useState(filters.search || "");
  const [advanced, setAdvanced] = useState(false);
  const [draft, setDraft] = useState<AuditFilters>(filters);
  const [savedName, setSavedName] = useState("");
  const [selected, setSelected] = useState("");

  function update(next: AuditFilters) {
    const clean = Object.fromEntries(Object.entries(next).filter(([, value]) => !!value));
    onChange({ filters: clean });
    setDraft(clean);
    setSearch(clean.search || "");
  }

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <form className="flex min-w-[14rem] flex-1 items-center gap-1" onSubmit={(event) => {
        event.preventDefault(); update({ ...filters, search: search.trim() });
      }}>
        <Input aria-label={t("Search audit events")} placeholder={t("Search audit events")} maxLength={200} value={search} onChange={(event) => setSearch(event.target.value)} />
        <Button type="submit" size="icon" variant="outline" aria-label={t("Search audit events")}><Search /></Button>
      </form>
      <select aria-label={t("Date and time")} className={selectStyle}
        value={presets.find(([key]) => JSON.stringify(range(key)) === JSON.stringify({ from: filters.from, to: filters.to }))?.[0] ?? ""}
        onChange={(event) => event.target.value ? update({ ...filters, ...range(event.target.value) }) : setAdvanced(true)}>
        <option value="">{t("Custom range")}</option>
        {presets.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select>
      <Button size="sm" variant="outline" aria-expanded={advanced} onClick={() => { setDraft(filters); setAdvanced(!advanced); }}>
        <Settings2 />{t("Filters")}
      </Button>
      {table && <>
        <label className="flex items-center gap-1 text-xs">
          <span className="sr-only">{t("Rows per page")}</span>
          <select className={selectStyle} aria-label={t("Rows per page")} value={preferences.limit} onChange={(event) => onChange({ limit: Number(event.target.value) })}>
            {[10, 25, 50, 100].map((count) => <option key={count} value={count}>{count} {t("Records")}</option>)}
          </select>
        </label>
        <Button size="sm" variant="outline" onClick={() => onChange({ compact: !preferences.compact })}>
          {t(preferences.compact ? "Compact" : "Comfortable")}
        </Button>
        <details className="relative">
          <summary className={`${selectStyle} flex cursor-pointer items-center`}>{t("Columns")}</summary>
          <div className="absolute right-0 z-20 mt-1 grid min-w-40 gap-2 rounded-md border border-admin-border bg-admin-surface p-3 shadow-lg">
            {Object.entries(optionalColumns).filter(([key]) => sensitive || key !== "ip_address").map(([key, label]) => (
              <label className="flex items-center gap-2 whitespace-nowrap text-sm" key={key}>
                <input type="checkbox" checked={preferences.visible.includes(key)} onChange={(event) =>
                  onChange({ visible: event.target.checked ? [...preferences.visible, key] : preferences.visible.filter((value) => value !== key) })} />
                {t(label)}
              </label>
            ))}
          </div>
        </details>
      </>}
    </div>
    {advanced && <form className="space-y-3 rounded-lg border border-admin-border bg-admin-surface p-3" onSubmit={(event) => {
      event.preventDefault(); update({ ...draft, search: search.trim() }); setAdvanced(false);
    }}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {([["from", "From"], ["to", "Through"]] as const).map(([key, label]) => <label className="space-y-1 text-xs" key={key}>
          <span>{t(label)}</span><Input type="date" value={dateInput(draft[key], key === "to")}
            onChange={(event) => setDraft({ ...draft, [key]: dateValue(event.target.value, key === "to") })} />
        </label>)}
        {filterFields.filter(([key]) => sensitive || key !== "ip").map(([key, label, options]) => <label className="min-w-0 space-y-1 text-xs" key={key}>
          <span>{t(label)}</span>
          {options ? <select className={`${selectStyle} w-full`} value={draft[key] || ""} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}>
            <option value="">—</option>{options.map((value) => <option key={value} value={value}>{title(value.toLowerCase())}</option>)}
          </select> : <Input maxLength={200} value={draft[key] || ""} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />}
        </label>)}
      </div>
      <Button type="submit" size="sm">{t("Apply")}</Button>
    </form>}
    <div className="flex flex-wrap items-center gap-2">
      {Object.entries(filters).filter(([key]) => sensitive || key !== "ip").map(([key, value]) => (
        <Button key={key} variant="secondary" size="sm" className="h-7" onClick={() => update({ ...filters, [key]: "" })}>
          <span className="max-w-56 truncate">{t(key === "from" ? "From" : key === "to" ? "Through" : filterLabels[key] || "Search audit events")} {key === "from" || key === "to" ? dateInput(value, key === "to") : value}</span>
          <X />
        </Button>
      ))}
      {!!Object.keys(filters).length && <Button size="sm" variant="ghost" onClick={() => update({})}>{t("Clear all")}</Button>}
      <details className="relative">
        <summary className="cursor-pointer text-sm text-admin-muted">{t("Saved filters")}</summary>
        <div className="absolute left-0 z-20 mt-1 grid min-w-64 gap-2 rounded-md border border-admin-border bg-admin-surface p-3 shadow-lg">
          {Object.keys(saved).length > 0 && <div className="flex gap-1">
            <select aria-label={t("Saved filters")} className={`${selectStyle} min-w-0 flex-1`} value={selected} onChange={(event) => {
              setSelected(event.target.value);
              if (saved[event.target.value]) update(saved[event.target.value]);
            }}>
              <option value="">—</option>{Object.keys(saved).map((name) => <option key={name}>{name}</option>)}
            </select>
            <Button size="icon" variant="ghost" aria-label={t("Delete saved filter")} disabled={!selected} onClick={() => {
              onChange({ saved: Object.fromEntries(Object.entries(saved).filter(([name]) => name !== selected)) });
              setSelected("");
            }}><X /></Button>
          </div>}
          <div className="flex gap-1">
            <Input aria-label={t("Filter name")} placeholder={t("Filter name")} maxLength={40} value={savedName} onChange={(event) => setSavedName(event.target.value)} />
            <Button size="sm" type="button" disabled={!savedName.trim()} onClick={() => {
              onChange({ saved: { ...saved, [savedName.trim()]: filters } }); setSavedName("");
            }}>{t("Save filter")}</Button>
          </div>
        </div>
      </details>
    </div>
  </div>;
}

function Workspace({ permissions, identity }: { permissions: string[]; identity: string }) {
  const { t, locale, setLocale } = useAuditLocale();
  const key = `office-guide:audit:${identity}`;
  const [preferences, setPreferences] = useState(() => readPreferences(key));
  const [active, setActive] = useState("overview");
  const [event, setEvent] = useState<string | null>(null);
  const focus = useRef<HTMLElement | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [create, { isLoading: exporting }] = useCreateAuditExportMutation();
  const can = (permission: string) => permissions.includes(permission);
  const sensitive = can("audit:view_sensitive");
  const filters = { ...preferences.filters };
  if (!sensitive) delete filters.ip;
  if (active === "security") filters.category = "security";
  if (active === "data") filters.category = "data";
  if (active === "users") filters.view = "users";
  const table = ["logs", "security", "data", "users"].includes(active);
  const filtering = table || ["overview", "alerts"].includes(active);
  const canManageSettings = can("audit:view_all") && (can("audit:manage_retention") || can("audit:manage_alerts"));
  const primary = tabs.filter(([id, , permission]) => (!permission || can(permission)) && (id !== "settings" || canManageSettings));
  const currentTab = primary.some(([id]) => id === active) ? active : "overview";
  const componentKey = JSON.stringify([filters, refresh, preferences.limit, active]);

  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(preferences)); } catch { /* Storage is optional. */ }
  }, [key, preferences]);

  function open(id: string) {
    if (!event) focus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEvent(id);
  }

  return <section aria-label={t("Audit Logs")} className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-admin-muted">{t("Review system activity, changes and security alerts.")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => setLocale(locale === "am" ? "en" : "am")}>{locale === "am" ? "English" : "አማርኛ"}</Button>
        <Button size="sm" variant="outline" onClick={() => setRefresh(refresh + 1)}><RefreshCw />{t("Refresh")}</Button>
        {(table || active === "overview") && can("audit:export") && <>
          <select aria-label={t("Format")} className={selectStyle} value={format} onChange={(change) => setFormat(change.target.value as ExportFormat)}>
            {["csv", "xlsx", "json"].map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}
          </select>
          <Button size="sm" disabled={exporting} onClick={async () => {
            try { await create({ filters, format }).unwrap(); toast.success(t("Export queued")); setActive("exports"); }
            catch { toast.error(t("Action could not be completed.")); }
          }}><Download />{t("Export")}</Button>
        </>}
      </div>
    </div>
    <Tabs value={currentTab} onValueChange={setActive} className="min-w-0">
      <div className="overflow-x-auto border-b border-admin-border">
        <TabsList className="h-10 justify-start gap-1 rounded-none bg-transparent p-0 [&_button]:px-3 [&_button]:data-[state=active]:bg-admin-chip [&_button]:data-[state=active]:text-admin-text">
          {primary.map(([id, label]) => <TabsTrigger key={id} value={id}>{t(label)}</TabsTrigger>)}
        </TabsList>
      </div>
      {filtering && <FilterToolbar preferences={preferences} table={table} sensitive={sensitive} onChange={(next) => setPreferences((before) => ({ ...before, ...next }))} />}
      <TabsContent value="overview"><Overview key={componentKey} filters={filters} canSeeAlerts={can("audit:view_security")} onOpen={open} /></TabsContent>
      {["logs", "security", "data", "users"].map((section) => <TabsContent key={section} value={section}>
        <AuditTable key={componentKey} filters={filters} compact={preferences.compact}
          limit={preferences.limit} visible={preferences.visible.filter((column) => sensitive || column !== "ip_address")} onOpen={open} />
      </TabsContent>)}
      {can("audit:view_security") && <TabsContent value="alerts"><Alerts key={componentKey} filters={filters} onOpen={open} canManage={can("audit:manage_alerts")} /></TabsContent>}
      {can("audit:export") && <TabsContent value="exports"><ExportHistory key={refresh} /></TabsContent>}
      {canManageSettings && <TabsContent value="settings">
        <AuditSettings key={refresh} canManageRetention={can("audit:manage_retention")} canManageAlerts={can("audit:manage_alerts")} />
      </TabsContent>}
    </Tabs>
    <AuditDrawer id={event} canCopy={can("audit:export")} onOpen={open} onClose={() => {
      setEvent(null);
      requestAnimationFrame(() => focus.current?.focus());
    }} />
  </section>;
}

export default function AuditLogsPage() {
  const { t } = useAuditLocale();
  const { data: session } = useSession();
  const { data: permissions, isError, refetch } = useGetAuditAccessQuery(undefined, { refetchOnMountOrArgChange: true });
  if (isError) return <AuditError retry={refetch} />;
  if (!permissions) return <AuditLoading />;
  if (!permissions.includes("audit:view")) return <p className="rounded-lg border border-admin-border p-4 text-sm">{t("Access denied")}</p>;
  return <Workspace key={session?.user?.id} permissions={permissions} identity={session?.user?.id || "current"} />;
}
