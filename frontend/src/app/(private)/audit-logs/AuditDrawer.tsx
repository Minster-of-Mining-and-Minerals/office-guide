"use client";

import { useState, type ReactNode } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type AuditLabel, useAuditLocale } from "@/i18n/audit";
import { useCopyAuditLogMutation, useGetAuditLogQuery, type AuditDetail } from "@/redux/api/auditLogApi";
import { ActionLabel, actorLabel, AuditBadge, AuditError, AuditLoading } from "./AuditTable";

const fieldLabels: Record<string, AuditLabel> = {
  full_name: "Full name", name_am: "Name in Amharic",
  description_am: "Description in Amharic", floor_number: "Floor number",
  room_number: "Room number", is_active: "Active", is_visible: "Visible",
  display_order: "Display order", media_url: "Media URL", last_login_at: "Last sign-in",
  password: "Password", created_at: "Created at", updated_at: "Updated at",
};

function Value({ value, exists, redacted }: { value: unknown; exists: boolean; redacted: boolean }) {
  const { t, date } = useAuditLocale();
  if (redacted) return t("Redacted");
  if (!exists) return t("Missing");
  if (value === null) return t("Null");
  if (value === "") return t("Empty");
  if (typeof value === "boolean") return t(value ? "Yes" : "No");
  if (typeof value === "object") {
    return <details><summary className="cursor-pointer">
      {Array.isArray(value) ? `[${value.length}]` : `{${Object.keys(value as object).length}}`}
    </summary><pre className="mt-2 whitespace-pre-wrap break-all text-xs">{JSON.stringify(value, null, 2)}</pre></details>;
  }
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))) return date(value);
  return String(value);
}

function Changes({ event }: { event: AuditDetail }) {
  const { t, title } = useAuditLocale();
  const [all, setAll] = useState(false);
  const policyChange = event.event_name === "audit.settings.updated";
  const before = event.before_data ?? (policyChange ? event.metadata.before as Record<string, unknown> : null);
  const after = event.after_data ?? (policyChange ? event.metadata.after as Record<string, unknown> : null);
  const allFields = Array.from(new Set([
    ...event.changed_fields, ...Object.keys(before || {}), ...Object.keys(after || {}),
  ])).sort();
  const changedFields = policyChange
    ? allFields.filter((key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]))
    : event.changed_fields;
  const fields = all ? allFields : changedFields;
  if (!fields.length) return <p className="text-sm text-admin-muted">{t("No field changes recorded.")}</p>;
  return <>
    <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
      {t("Show unchanged fields")}</label>
    <div className="overflow-auto">
      <table className="w-full table-fixed border-separate border-spacing-y-1 text-sm">
        <thead><tr className="text-left text-admin-muted">
          {[ "Field", "Before", "After" ].map((key) => <th key={key} className="px-2 font-medium">{t(key as AuditLabel)}</th>)}
        </tr></thead>
        <tbody>{fields.map((field) => {
          const changed = changedFields.includes(field);
          const masked = /password|secret|token|otp/i.test(field) ||
            (["email", "phone_number", "profile_image", "contact_person", "contact_phone"].includes(field) &&
             !Object.hasOwn(before || {}, field) && !Object.hasOwn(after || {}, field));
          return <tr key={field} className="[&_td]:break-words [&_td]:p-2 [&_td]:align-top">
            <td>{fieldLabels[field] ? t(fieldLabels[field]) : title(field)}</td>
            <td className={changed ? "bg-admin-bad/10 text-admin-bad" : "bg-admin-raise"}>
              <Value redacted={masked && !!before} exists={Object.hasOwn(before || {}, field)} value={before?.[field]} />
            </td>
            <td className={changed ? "bg-admin-ok/10 text-admin-ok" : "bg-admin-raise"}>
              <Value redacted={masked && !!after} exists={Object.hasOwn(after || {}, field)} value={after?.[field]} />
            </td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </>;
}

function Details({ items }: { items: [AuditLabel, ReactNode][] }) {
  const { t } = useAuditLocale();
  return <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
    {items.map(([key, value]) => <div className="min-w-0 rounded-md border border-admin-border p-3" key={key}>
      <dt className="text-xs text-admin-muted">{t(key)}</dt>
      <dd className="mt-1 break-words text-sm">{value ?? "—"}</dd>
    </div>)}
  </dl>;
}

export function AuditDrawer({ id, canCopy, onOpen, onClose }: {
  id: string | null; canCopy: boolean; onOpen: (id: string) => void; onClose: () => void;
}) {
  const { t, date, title } = useAuditLocale();
  const { currentData: event, isError, refetch } = useGetAuditLogQuery(id ?? "", { skip: !id });
  const [copy, { isLoading }] = useCopyAuditLogMutation();
  const ua = event?.user_agent || "";
  const browser = ["Edg", "Firefox", "Chrome", "Safari"].find((name) => ua.includes(name));
  const os = ["Android", "iPhone", "iPad", "Windows", "Mac OS X", "Linux"].find((name) => ua.includes(name));
  const [method, ...endpoint] = event?.request?.split(" ") ?? [];
  return (
    <Sheet open={!!id} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="w-full gap-0 border-admin-border bg-admin-surface text-admin-text sm:max-w-2xl">
        <SheetHeader className="border-b border-admin-border px-5 pb-4 pr-12">
          <SheetTitle>{event ? <ActionLabel item={event} /> : t("Details")}</SheetTitle>
          <SheetDescription className="break-all">{event?.event_uid || id}</SheetDescription>
          {event && <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-admin-muted">
            <AuditBadge value={event.status} /><AuditBadge value={event.severity} />
            <time dateTime={event.occurred_at} title={event.occurred_at}>{date(event.occurred_at)}</time>
          </div>}
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-5">
          {isError ? <AuditError retry={refetch} /> : !event ? <AuditLoading /> : (
            <Tabs key={event.id} defaultValue="overview">
              <TabsList className="mb-3 h-auto w-full flex-wrap justify-start gap-1 bg-admin-raise">
                <TabsTrigger value="overview">{t("Overview")}</TabsTrigger>
                <TabsTrigger value="changes">{t("Changes")}</TabsTrigger>
                <TabsTrigger value="technical">{t("Technical details")}</TabsTrigger>
                <TabsTrigger value="related">{t("Related events")}</TabsTrigger>
              </TabsList>
              <TabsContent value="overview">
                <Details items={[
                  ["Actor", actorLabel(event, t)], ["User ID", event.actor_id],
                  ["Role", event.actor_roles.join(", ") || null], ["Department", event.department_id],
                  ["Organization", event.organization_id], ["Action", title(event.event_name)],
                  ["Module", title(event.module)], ["Resource", event.record_label || title(event.resource)],
                  ["Resource ID", event.record_id], ["Description", event.description],
                  ["Reason", event.reason], ["Status", <AuditBadge key="status" value={event.status} />],
                  ["Date and time", date(event.occurred_at)],
                ]} />
              </TabsContent>
              <TabsContent value="changes"><Changes event={event} /></TabsContent>
              <TabsContent value="technical">
                <Details items={[
                  ["IP address", event.ip_address], ["Browser", browser], ["Operating system", os],
                  ["Device", ua ? (/Mobile|Android|iPhone|iPad/i.test(ua) ? "Mobile" : "Desktop") : null],
                  ["User agent", event.user_agent], ["HTTP method", method], ["API endpoint", endpoint.join(" ") || null],
                  ["HTTP status", event.http_status], ["Request ID", event.request_id], ["Correlation ID", event.correlation_id],
                  ["Session reference", event.session_id], ["Source", title(event.source)], ["Error code", event.error_code],
                  ["Ingested at", event.ingested_at ? date(event.ingested_at) : null],
                ]} />
              </TabsContent>
              <TabsContent value="related">
                {event.related.length ? <ol className="space-y-3 border-l border-admin-border pl-4">
                  {event.related.map((item) => <li key={item.id}>
                    <time dateTime={item.occurred_at} className="block text-xs text-admin-muted">{date(item.occurred_at)}</time>
                    <Button variant="link" className="h-auto px-0 py-1" onClick={() => onOpen(item.id)}><ActionLabel item={item} /></Button>
                    <p className="text-xs text-admin-muted">{actorLabel(item, t)}</p>
                  </li>)}
                </ol> : <p className="text-sm text-admin-muted">{t("No results found.")}</p>}
              </TabsContent>
            </Tabs>
          )}
        </div>
        {canCopy && event && <footer className="border-t border-admin-border p-4">
          <Button variant="outline" size="sm" disabled={isLoading} onClick={async () => {
            try {
              const safe = await copy(event.id).unwrap();
              await navigator.clipboard.writeText(JSON.stringify(safe, null, 2));
              toast.success(t("Copied"));
            } catch { toast.error(t("Action could not be completed.")); }
          }}><Copy />{t("Copy JSON")}</Button>
        </footer>}
      </SheetContent>
    </Sheet>
  );
}
