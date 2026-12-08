import { baseApi } from "@/redux/baseApi";

export interface AuditEntry {
  id: string;
  event_uid: string;
  event_name: string;
  occurred_at: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_roles: string[];
  actor_type: string;
  action: string;
  resource: string;
  record_id: string;
  record_label: string | null;
  module: string;
  description: string | null;
  category: string;
  status: "SUCCESS" | "FAILED" | "DENIED";
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  source: string;
  ip_address: string | null;
  department_id: string | null;
  organization_id: string | null;
  request_id: string | null;
  correlation_id: string | null;
}

export interface AuditDetail extends AuditEntry {
  schema_version: number;
  ingested_at: string | null;
  changed_fields: string[];
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  request: string | null;
  user_agent: string | null;
  http_status: number | null;
  session_id: string | null;
  error_code: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  related: AuditEntry[];
}

export type AuditFilters = Record<string, string>;
export interface AuditPage { results: AuditEntry[]; nextCursor: string | null }
export interface AuditSeries { label: string; count: number }
export interface AuditOverview {
  summary: Record<"total" | "activeUsers" | "success" | "failed" | "denied" | "critical", number>;
  timeline: AuditSeries[] | null;
  modules: AuditSeries[] | null;
  departments: AuditSeries[] | null;
  actions: AuditSeries[] | null;
  actors: AuditSeries[] | null;
}

export interface AuditAlert {
  id: string;
  rule: string;
  event_id: string | null;
  occurred_at: string;
  severity: AuditEntry["severity"];
  event_count: number;
  state: "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
}

export type ExportFormat = "csv" | "xlsx" | "json";
export interface ExportJob {
  id: string;
  format: ExportFormat;
  status: "QUEUED" | "RUNNING" | "READY" | "FAILED" | "EXPIRED";
  row_count: number | null;
  enqueued_at: string;
  error_code: string | null;
}
export interface AuditPolicy {
  retention_days: number | null;
  alert_rules: Record<string, { threshold: number; minutes: number; enabled: boolean }>;
}

const unwrap = <T>(response: { data: T }) => response.data;

const auditLogApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getAuditAccess: builder.query<string[], void>({
      query: () => "/audit-logs/access",
      transformResponse: unwrap<string[]>,
    }),
    getAuditLogs: builder.query<AuditPage, AuditFilters>({
      query: (params) => ({ url: "/audit-logs", params }),
      transformResponse: unwrap<AuditPage>,
    }),
    getAuditOverview: builder.query<AuditOverview, AuditFilters>({
      query: (params) => ({ url: "/audit-logs/overview", params }),
      transformResponse: unwrap<AuditOverview>,
    }),
    getAuditLog: builder.query<AuditDetail, string>({
      query: (id) => `/audit-logs/${id}`,
      transformResponse: unwrap<AuditDetail>,
    }),
    copyAuditLog: builder.mutation<Omit<AuditDetail, "related">, string>({
      query: (id) => ({ url: `/audit-logs/${id}/copy`, method: "POST" }),
      transformResponse: unwrap<Omit<AuditDetail, "related">>,
    }),
    getAuditAlerts: builder.query<AuditAlert[], AuditFilters>({
      query: (params) => ({ url: "/audit-logs/alerts", params }),
      transformResponse: unwrap<AuditAlert[]>,
      providesTags: ["AuditAlerts"],
    }),
    updateAuditAlert: builder.mutation<void, { id: string; state: "ACKNOWLEDGED" | "RESOLVED" }>({
      query: ({ id, state }) => ({ url: `/audit-logs/alerts/${id}`, method: "PATCH", body: { state } }),
      invalidatesTags: ["AuditAlerts"],
    }),
    getAuditExports: builder.query<ExportJob[], void>({
      query: () => "/audit-logs/exports",
      transformResponse: unwrap<ExportJob[]>,
      providesTags: ["AuditExports"],
    }),
    createAuditExport: builder.mutation<Pick<ExportJob, "id" | "status" | "format">, { format: ExportFormat; filters: AuditFilters }>({
      query: (body) => ({ url: "/audit-logs/exports", method: "POST", body }),
      transformResponse: unwrap<Pick<ExportJob, "id" | "status" | "format">>,
      invalidatesTags: ["AuditExports"],
    }),
    getAuditPolicy: builder.query<AuditPolicy, void>({
      query: () => "/audit-logs/settings",
      transformResponse: unwrap<AuditPolicy>,
      providesTags: ["AuditPolicy"],
    }),
    updateAuditPolicy: builder.mutation<AuditPolicy, Partial<AuditPolicy>>({
      query: (body) => ({ url: "/audit-logs/settings", method: "PATCH", body }),
      transformResponse: unwrap<AuditPolicy>,
      invalidatesTags: ["AuditPolicy"],
    }),
  }),
});

export const {
  useGetAuditAccessQuery, useGetAuditLogsQuery, useGetAuditOverviewQuery, useGetAuditLogQuery,
  useCopyAuditLogMutation, useGetAuditAlertsQuery, useUpdateAuditAlertMutation,
  useGetAuditExportsQuery, useCreateAuditExportMutation, useGetAuditPolicyQuery, useUpdateAuditPolicyMutation,
} = auditLogApi;
