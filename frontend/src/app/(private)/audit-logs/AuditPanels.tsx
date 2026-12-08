"use client";

import { useEffect, useState } from "react";
import { Activity, CircleCheck, CircleX, ShieldAlert, ShieldOff, Users, Download, ExternalLink } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { type AuditLabel, useAuditLocale } from "@/i18n/audit";
import {
  type AuditFilters, type AuditPolicy, type AuditSeries,
  useGetAuditOverviewQuery, useGetAuditAlertsQuery, useUpdateAuditAlertMutation,
  useGetAuditExportsQuery, useGetAuditPolicyQuery, useUpdateAuditPolicyMutation,
} from "@/redux/api/auditLogApi";
import { AuditBadge, AuditError, AuditLoading } from "./AuditTable";

const metrics = [
  ["total", "Total audit events", Activity], ["activeUsers", "Active users", Users],
  ["success", "Successful actions", CircleCheck], ["failed", "Failed actions", CircleX],
  ["denied", "Access denied", ShieldOff], ["critical", "Critical security events", ShieldAlert],
] as const;

const ruleLabels: Record<string, [string, string]> = {
  failed_logins: ["Repeated failed sign-ins", "ተደጋጋሚ ያልተሳካ መግባት"],
  unusual_authentication: ["Sign-ins from multiple IP addresses", "ከብዙ የአይፒ አድራሻዎች መግባት"],
  denied_access: ["Denied access", "የተከለከለ መዳረሻ"],
  privilege_changes: ["Privilege changes", "የፍቃድ ለውጦች"],
  bulk_deletion: ["Bulk deletion", "የጅምላ ስረዛ"],
  bulk_exports: ["Large audit exports", "ትልቅ የኦዲት ፋይል ወደ ውጭ መላክ"],
  configuration_changes: ["Sensitive configuration changes", "ወሳኝ የውቅር ለውጦች"],
  unexpected_requests: ["Repeated API failures", "ተደጋጋሚ የAPI ውድቀቶች"],
  integrity: ["Audit integrity and ingestion", "የኦዲት ትክክለኛነት እና ምዝገባ"],
};

function Series({ label, data }: { label: AuditLabel; data: AuditSeries[] | null }) {
  const { t, title, number } = useAuditLocale();
  return <section className="rounded-lg border border-admin-border bg-admin-surface p-4">
    <h2 className="mb-3 text-sm font-semibold">{t(label)}</h2>
    {data?.length ? <ul className="space-y-2">
      {data.map((item) => <li key={item.label} className="flex items-center justify-between gap-3 border-b border-admin-border pb-1.5 text-sm last:border-0">
        <span className="truncate text-admin-muted">{title(item.label || "system")}</span>
        <span className="tabular-nums">{number(item.count)}</span>
      </li>)}
    </ul> : <p className="text-sm text-admin-muted">{t("No results found.")}</p>}
  </section>;
}

export function Overview({ filters, canSeeAlerts, onOpen }: {
  filters: AuditFilters; canSeeAlerts: boolean; onOpen: (id: string) => void;
}) {
  const { t, number } = useAuditLocale();
  const { currentData: data, isError, refetch } = useGetAuditOverviewQuery(filters, { refetchOnMountOrArgChange: true });
  if (isError) return <AuditError retry={refetch} />;
  if (!data) return <AuditLoading />;
  const outcome = [
    { label: t("Success"), count: data.summary.success },
    { label: t("Failed"), count: data.summary.failed },
    { label: t("Denied"), count: data.summary.denied },
  ];
  return <div className="space-y-4">
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {metrics.map(([key, label, Icon]) => <div key={key} className="rounded-lg border border-admin-border bg-admin-surface p-3">
        <dt className="flex items-center gap-2 text-xs text-admin-muted"><Icon className="size-4 shrink-0" />{t(label)}</dt>
        <dd className="mt-1 text-2xl font-semibold tabular-nums">{number(data.summary[key])}</dd>
      </div>)}
    </dl>
    <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
      <section className="min-w-0 rounded-lg border border-admin-border bg-admin-surface p-4">
        <h2 className="text-sm font-semibold">{t("Activity over time")}</h2>
        {data.timeline?.length ? <ChartContainer className="mt-2 h-52 w-full aspect-auto" config={{ count: { label: t("Records"), color: "rgb(var(--a-accent))" } }}>
          <BarChart data={data.timeline} accessibilityLayer>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickFormatter={(label: string) => label.slice(5)} minTickGap={22} />
            <YAxis allowDecimals={false} width={38} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="count" fill="var(--color-count)" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ChartContainer> : <p className="mt-3 text-sm text-admin-muted">{t("No results found.")}</p>}
      </section>
      <Series label="Outcomes" data={outcome} />
    </div>
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      <Series label="Activity by module" data={data.modules} />
      <Series label="Activity by department" data={data.departments} />
      <Series label="Activity by action" data={data.actions} />
      <Series label="Most active users" data={data.actors} />
    </div>
    {canSeeAlerts && <Alerts filters={filters} onOpen={onOpen} recent />}
  </div>;
}

export function Alerts({ filters, onOpen, canManage, recent }: {
  filters: AuditFilters; onOpen: (id: string) => void; canManage?: boolean; recent?: boolean;
}) {
  const { t, title, date, number, locale } = useAuditLocale();
  const { currentData: alerts, isError, refetch } = useGetAuditAlertsQuery(filters, { refetchOnMountOrArgChange: true });
  const [update, { isLoading }] = useUpdateAuditAlertMutation();
  if (isError) return <AuditError retry={refetch} />;
  if (!alerts) return <AuditLoading />;
  return <section className="rounded-lg border border-admin-border bg-admin-surface">
    {recent && <h2 className="p-4 text-sm font-semibold">{t("Recent alerts")}</h2>}
    {!alerts.length ? <p className="p-4 text-sm text-admin-muted">{t("No results found.")}</p> : (
      <ul className="divide-y divide-admin-border">
        {(recent ? alerts.slice(0, 5) : alerts).map((alert) => <li key={alert.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div>
            <p className="text-sm font-medium">{ruleLabels[alert.rule]?.[locale === "am" ? 1 : 0] || title(alert.rule)}</p>
            <p className="text-xs text-admin-muted">{date(alert.occurred_at)} · {number(alert.event_count)} {t("Records")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AuditBadge value={alert.severity} /><AuditBadge value={alert.state} />
            {alert.event_id && <Button size="sm" variant="ghost" onClick={() => onOpen(alert.event_id!)}><ExternalLink />{t("Details")}</Button>}
            {canManage && alert.state !== "RESOLVED" && (["ACKNOWLEDGED", "RESOLVED"] as const)
              .filter((state) => alert.state !== state).map((state) => <Button key={state} size="sm" variant="outline" disabled={isLoading} onClick={async () => {
                try { await update({ id: alert.id, state }).unwrap(); }
                catch { toast.error(t("Action could not be completed.")); }
              }}>{t(state === "RESOLVED" ? "Resolve" : "Acknowledge")}</Button>)}
          </div>
        </li>)}
      </ul>
    )}
  </section>;
}

export function ExportHistory() {
  const { t, date, number } = useAuditLocale();
  const { currentData: jobs, isError, refetch } = useGetAuditExportsQuery(undefined, { refetchOnMountOrArgChange: true });
  const pending = jobs?.some((job) => ["QUEUED", "RUNNING"].includes(job.status));
  useEffect(() => {
    if (pending) {
      const timer = window.setInterval(() => refetch(), 5000);
      return () => window.clearInterval(timer);
    }
  }, [pending, refetch]);
  if (isError) return <AuditError retry={refetch} />;
  if (!jobs) return <AuditLoading />;
  return <ul className="divide-y divide-admin-border rounded-lg border border-admin-border bg-admin-surface">
    {jobs.length ? jobs.map((job) => <li key={job.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{job.format.toUpperCase()} · {date(job.enqueued_at)}</p>
        <span className="break-all text-xs text-admin-muted">{job.id} {job.error_code ? `· ${job.error_code}` : ""}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {job.row_count !== null && <span className="text-xs text-admin-muted">{number(job.row_count)} {t("Records")}</span>}
        <AuditBadge value={job.status} />
        {job.status === "READY" && <Button asChild size="sm" variant="outline">
          <a href={`/audit-download/${job.id}`}><Download />{t("Download")}</a>
        </Button>}
      </div>
    </li>) : <li className="p-4 text-sm text-admin-muted">{t("No results found.")}</li>}
  </ul>;
}

function PolicyForm({ initial, canManageRetention, canManageAlerts }: {
  initial: AuditPolicy; canManageRetention: boolean; canManageAlerts: boolean;
}) {
  const { t, title, locale } = useAuditLocale();
  const [policy, setPolicy] = useState(initial);
  const [save, { isLoading }] = useUpdateAuditPolicyMutation();
  return <form className="space-y-4 rounded-lg border border-admin-border bg-admin-surface p-4" onSubmit={async (event) => {
    event.preventDefault();
    try {
      await save({
        ...(canManageRetention ? { retention_days: policy.retention_days } : {}),
        ...(canManageAlerts ? { alert_rules: policy.alert_rules } : {}),
      }).unwrap();
      toast.success(t("Settings saved"));
    }
    catch { toast.error(t("Action could not be completed.")); }
  }}>
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!canManageRetention} checked={policy.retention_days !== null}
          onChange={(event) => setPolicy({ ...policy, retention_days: event.target.checked ? 365 : null })} />
        {t("Automatic retention")}
      </label>
      {policy.retention_days !== null && <label className="text-sm">{t("Retention days")}
        <Input className="mt-1 w-28" type="number" min={30} max={3650} required disabled={!canManageRetention}
          value={policy.retention_days || ""} onChange={(event) => setPolicy({ ...policy, retention_days: Number(event.target.value) })} />
      </label>}
    </div>
    <ul className="divide-y divide-admin-border border-y border-admin-border">
      {Object.entries(policy.alert_rules).map(([id, rule]) => <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <span className="text-sm font-medium">{ruleLabels[id]?.[locale === "am" ? 1 : 0] || title(id)}</span>
        <div className="flex items-end gap-3">
          <label className="flex items-center gap-2 pb-2 text-xs">
            <input type="checkbox" disabled={!canManageAlerts} checked={rule.enabled} onChange={(event) =>
              setPolicy({ ...policy, alert_rules: { ...policy.alert_rules, [id]: { ...rule, enabled: event.target.checked } } })} />
            {t("Enabled")}
          </label>
          {(["threshold", "minutes"] as const).map((field) => <label key={field} className="text-xs">{t(field === "threshold" ? "Threshold" : "Minutes")}
            <Input className="mt-1 w-24" type="number" min={1} max={field === "minutes" ? 1440 : 10000000}
              disabled={!canManageAlerts} required value={rule[field] || ""} onChange={(event) =>
                setPolicy({ ...policy, alert_rules: { ...policy.alert_rules, [id]: { ...rule, [field]: Number(event.target.value) } } })} />
          </label>)}
        </div>
      </li>)}
    </ul>
    <Button type="submit" disabled={isLoading}>{t("Save settings")}</Button>
  </form>;
}

export function AuditSettings({ canManageRetention, canManageAlerts }: {
  canManageRetention: boolean; canManageAlerts: boolean;
}) {
  const { currentData, isError, refetch } = useGetAuditPolicyQuery(undefined, { refetchOnMountOrArgChange: true });
  if (isError) return <AuditError retry={refetch} />;
  if (!currentData) return <AuditLoading />;
  return <PolicyForm key={JSON.stringify(currentData)} initial={currentData} canManageRetention={canManageRetention} canManageAlerts={canManageAlerts} />;
}
