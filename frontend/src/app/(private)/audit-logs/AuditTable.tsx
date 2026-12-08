"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, ExternalLink, FilePlus2, LogIn, LogOut, Pencil, ShieldAlert, Trash2 } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type AuditLabel, useAuditLocale } from "@/i18n/audit";
import { type AuditEntry, type AuditFilters, useGetAuditLogsQuery } from "@/redux/api/auditLogApi";
import { cn } from "@/lib/utils";

export const optionalColumns: Record<string, AuditLabel> = {
  department_id: "Department", ip_address: "IP address", source: "Source",
  record_id: "Resource ID", event_uid: "Event ID", request_id: "Request ID",
};

const tones: Record<string, string> = {
  SUCCESS: "text-admin-ok border-admin-ok/50",
  FAILED: "text-admin-bad border-admin-bad/50",
  DENIED: "text-admin-warn border-admin-warn/50",
  WARNING: "text-admin-warn border-admin-warn/50",
  HIGH: "text-admin-bad border-admin-bad/50",
  CRITICAL: "bg-admin-bad/10 text-admin-bad border-admin-bad/60",
};

const actions = {
  create: { icon: FilePlus2, tone: "text-admin-ok" },
  update: { icon: Pencil, tone: "text-admin-info" },
  delete: { icon: Trash2, tone: "text-admin-bad" },
  login: { icon: LogIn, tone: "text-admin-info" },
  logout: { icon: LogOut, tone: "text-admin-info" },
  export: { icon: Download, tone: "text-cyan-700 dark:text-cyan-300" },
  access: { icon: ShieldAlert, tone: "text-admin-warn" },
};

export function AuditBadge({ value }: { value: string }) {
  const { title } = useAuditLocale();
  return <Badge variant="outline" className={cn("font-medium", tones[value])}>{title(value.toLowerCase())}</Badge>;
}

export function actorLabel(event: AuditEntry, t: (label: AuditLabel) => string) {
  return event.actor_name || t(event.actor_type === "api" ? "Unauthenticated" : "System");
}

export function ActionLabel({ item }: { item: AuditEntry }) {
  const { title, locale } = useAuditLocale();
  const { icon: Icon, tone } = actions[item.action as keyof typeof actions] ?? { icon: ExternalLink, tone: "text-admin-muted" };
  const action = locale === "am" ? title(item.action) : title(item.event_name?.split(".").at(-1) || item.action);
  return <span className="inline-flex items-center gap-2"><Icon className={cn("size-4", tone)} />{action}</span>;
}

export function AuditError({ retry }: { retry: () => void }) {
  const { t } = useAuditLocale();
  return <div role="alert" className="flex items-center justify-between gap-4 rounded-lg border border-admin-border p-4">
    <p className="text-sm">{t("Could not load audit data.")}</p>
    <Button size="sm" variant="outline" onClick={retry}>{t("Retry")}</Button>
  </div>;
}

export function AuditLoading() {
  return <div role="status" aria-busy="true" className="space-y-2 p-4">
    {Array.from({ length: 5 }, (_, row) => <Skeleton key={row} className="h-8 bg-admin-chip" />)}
  </div>;
}

export function AuditTable({ filters, compact, visible, limit, onOpen }: {
  filters: AuditFilters;
  compact: boolean;
  visible: string[];
  limit: number;
  onOpen: (id: string) => void;
}) {
  const { t, title, date } = useAuditLocale();
  const [cursors, setCursors] = useState<string[]>([]);
  const [order, setOrder] = useState({ sort: "occurred_at", direction: "desc" });
  const cursor = cursors.at(-1);
  const { currentData, isError, isFetching, refetch } = useGetAuditLogsQuery({
    ...filters, ...order, limit: String(limit), ...(cursor ? { cursor } : {}),
  }, { refetchOnMountOrArgChange: true });

  function sort(key: string) {
    setCursors([]);
    setOrder({ sort: key, direction: order.sort === key && order.direction === "desc" ? "asc" : "desc" });
  }

  function sortHead(key: string, label: AuditLabel) {
    const selected = order.sort === key;
    const Icon = selected ? (order.direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <TableHead aria-sort={selected ? (order.direction === "asc" ? "ascending" : "descending") : "none"}>
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => sort(key)}>
          {t(label)}<Icon className="text-admin-muted" />
        </Button>
      </TableHead>
    );
  }

  if (isError) return <AuditError retry={refetch} />;
  return (
    <div className="rounded-lg border border-admin-border bg-admin-surface">
      <div className="max-h-[65dvh] overflow-auto [&_[data-slot=table-container]]:overflow-visible">
        <Table aria-label={t("All audit logs")} aria-busy={isFetching}>
          <TableHeader className="sticky top-0 z-10 bg-admin-raise shadow-sm">
            <TableRow>
              {sortHead("actor_name", "Actor")}
              {sortHead("action", "Action")}
              <TableHead>{t("Description")}</TableHead>
              {sortHead("module", "Module")}
              <TableHead>{t("Resource")}</TableHead>
              {sortHead("status", "Status")}
              {sortHead("severity", "Severity")}
              {sortHead("occurred_at", "Date and time")}
              {visible.map((key) => <TableHead key={key}>{t(optionalColumns[key])}</TableHead>)}
              <TableHead><span className="sr-only">{t("Details")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!currentData && isFetching ? (
              <TableRow><TableCell colSpan={9 + visible.length}><AuditLoading /></TableCell></TableRow>
            ) : !currentData?.results.length ? (
              <TableRow><TableCell className="h-24 text-center text-admin-muted" colSpan={9 + visible.length}>{t("No results found.")}</TableCell></TableRow>
            ) : currentData.results.map((item) => (
              <TableRow key={item.id} className={cn("cursor-pointer", compact && "[&_td]:py-1")} onClick={() => onOpen(item.id)}>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Avatar className="size-7"><AvatarFallback className="bg-admin-chip text-[10px]">
                      {actorLabel(item, t).split(" ").slice(0, 2).map((part) => part[0]).join("")}
                    </AvatarFallback></Avatar>
                    <div>
                      <div>{actorLabel(item, t)}</div>
                      <div className="max-w-40 truncate text-xs text-admin-muted">{item.actor_roles.join(", ") || "—"}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell><ActionLabel item={item} /></TableCell>
                <TableCell className="max-w-64 truncate" title={item.description || undefined}>{item.description || title(item.event_name)}</TableCell>
                <TableCell>{title(item.module)}</TableCell>
                <TableCell className="max-w-48 truncate" title={item.record_label || item.record_id}>{item.record_label || title(item.resource)}</TableCell>
                <TableCell><AuditBadge value={item.status} /></TableCell>
                <TableCell><AuditBadge value={item.severity} /></TableCell>
                <TableCell className="tabular-nums text-admin-muted">{date(item.occurred_at)}</TableCell>
                {visible.map((key) => <TableCell key={key} className="text-xs text-admin-muted">{item[key as keyof AuditEntry] || "—"}</TableCell>)}
                <TableCell>
                  <Button size="sm" variant="ghost" onClick={(event) => { event.stopPropagation(); onOpen(item.id); }}>
                    {t("Details")}<ExternalLink />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex items-center justify-between border-t border-admin-border p-3">
        <span className="text-sm text-admin-muted">{t("Page")} {cursors.length + 1}</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={!cursors.length || isFetching} onClick={() => setCursors(cursors.slice(0, -1))}>{t("Previous")}</Button>
          <Button size="sm" variant="outline" disabled={!currentData?.nextCursor || isFetching} onClick={() => {
            if (currentData?.nextCursor) setCursors([...cursors, currentData.nextCursor]);
          }}>{t("Next")}</Button>
        </div>
      </div>
    </div>
  );
}
