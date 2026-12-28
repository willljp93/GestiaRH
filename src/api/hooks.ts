import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { dataAdapter } from './adapter';
import type {
  AdminUserSaveInput,
  ApprovedPosition,
  AuditStatus,
  CatalogItem,
  DashboardFilter,
  DashboardWidget,
  ReportTemplate,
  SalaryScale,
  SchemaColumn,
  SystemUiSettings,
  VacationPlan,
  VacationRecord,
  WorkHistoryPeriod,
  WorkerExtraProfile,
  WorkerQuery,
  WorkerRecord,
} from './types';

export const qk = {
  months: ['months'] as const,
  workers: (monthId: string) => ['workers', monthId] as const,
  workersPage: (query: WorkerQuery) => ['workers', query.monthId, query] as const,
  schema: ['schema'] as const,
  catalogs: ['catalogs'] as const,
  scales: ['scales'] as const,
  approvedPositions: (year: number) => ['approved-positions', year] as const,
  approvedOverview: (year: number, monthId?: string | null) =>
    ['approved-overview', year, monthId ?? 'auto'] as const,
  audit: (monthId?: string) => ['audit', monthId ?? 'all'] as const,
  dashboard: ['dashboard-widgets'] as const,
  dashboardSummary: (monthId: string, filter?: DashboardFilter) =>
    ['dashboard-summary', monthId, filter ?? {}] as const,
  users: ['users'] as const,
  loginProfiles: ['login-profiles'] as const,
  systemUiSettings: ['system-ui-settings'] as const,
  authAudit: ['auth-audit'] as const,
  compare: (baseId: string, targetId: string) => ['compare', baseId, targetId] as const,
  backups: ['backups'] as const,
  notifications: (userId: string) => ['notifications', userId] as const,
  vacaciones: ['vacaciones'] as const,
  vacacionPlanes: (year?: number) => ['vacacion-planes', year ?? 'all'] as const,
  workerExtraProfiles: ['worker-extra-profiles'] as const,
  reportTemplates: ['report-templates'] as const,
  workHistory: (ci: string) => ['work-history', ci] as const,
};

export function useMonthsQuery() {
  return useQuery({ queryKey: qk.months, queryFn: () => dataAdapter.listMonths() });
}

export function useWorkersQuery(monthId: string) {
  return useQuery({
    queryKey: qk.workers(monthId),
    queryFn: () => dataAdapter.listWorkers(monthId),
    enabled: Boolean(monthId),
  });
}

export function useWorkersPageQuery(query: WorkerQuery) {
  return useQuery({
    queryKey: qk.workersPage(query),
    queryFn: () => dataAdapter.listWorkersPage(query),
    enabled: Boolean(query.monthId),
  });
}

export function useSchemaQuery() {
  return useQuery({ queryKey: qk.schema, queryFn: () => dataAdapter.getSchema() });
}

export function useCatalogsQuery() {
  return useQuery({ queryKey: qk.catalogs, queryFn: () => dataAdapter.getCatalogs() });
}

export function useSalaryScalesQuery() {
  return useQuery({ queryKey: qk.scales, queryFn: () => dataAdapter.getSalaryScales() });
}

export function useApprovedPositionsQuery(year: number) {
  return useQuery({
    queryKey: qk.approvedPositions(year),
    queryFn: () => dataAdapter.listApprovedPositions(year),
  });
}

export function useApprovedOverviewQuery(year: number, monthId?: string | null) {
  return useQuery({
    queryKey: qk.approvedOverview(year, monthId),
    queryFn: () => dataAdapter.getApprovedPositionsOverview(year, monthId),
  });
}

export function useAuditQuery(monthId?: string) {
  return useQuery({
    queryKey: qk.audit(monthId),
    queryFn: () => dataAdapter.getAuditItems(monthId),
  });
}

export function useDashboardWidgetsQuery() {
  return useQuery({ queryKey: qk.dashboard, queryFn: () => dataAdapter.getDashboardWidgets() });
}

export function useDashboardSummaryQuery(monthId: string, filter?: DashboardFilter) {
  return useQuery({
    queryKey: qk.dashboardSummary(monthId, filter),
    queryFn: () => dataAdapter.getDashboardSummary(monthId, filter),
    enabled: Boolean(monthId),
  });
}

export function useUsersQuery() {
  return useQuery({ queryKey: qk.users, queryFn: () => dataAdapter.getUsers() });
}

export function useLoginProfilesQuery() {
  return useQuery({ queryKey: qk.loginProfiles, queryFn: () => dataAdapter.listLoginProfiles() });
}

export function useSystemUiSettingsQuery() {
  return useQuery({
    queryKey: qk.systemUiSettings,
    queryFn: () => dataAdapter.getSystemUiSettings(),
  });
}

export function useAuthAuditQuery(enabled = true) {
  return useQuery({
    queryKey: qk.authAudit,
    queryFn: () => dataAdapter.listAuthAudit(40),
    enabled,
  });
}

export function useComparisonQuery(baseMonthId: string, targetMonthId: string) {
  return useQuery({
    queryKey: qk.compare(baseMonthId, targetMonthId),
    queryFn: () => dataAdapter.compareMonths(baseMonthId, targetMonthId),
    enabled: Boolean(baseMonthId && targetMonthId),
  });
}

export function useBackupsQuery() {
  return useQuery({ queryKey: qk.backups, queryFn: () => dataAdapter.listBackups() });
}

export function useNotificationsQuery(userId: string | undefined) {
  return useQuery({
    queryKey: qk.notifications(userId ?? ''),
    queryFn: () => dataAdapter.listNotifications(),
    enabled: Boolean(userId),
  });
}

export function useSaveWorkerMutation(monthId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (worker: WorkerRecord) => dataAdapter.saveWorker(worker),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workers', monthId] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['approved-overview'] });
      qc.invalidateQueries({ queryKey: ['compare'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
    },
  });
}

export function useDeleteWorkersMutation(monthId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => dataAdapter.deleteWorkers(monthId, ids),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workers', monthId] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['approved-overview'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
      qc.invalidateQueries({ queryKey: ['compare'] });
    },
  });
}

export function useBulkReclassifyWorkersMutation(monthId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { ids: string[]; newArea?: string; newVinculo?: string }) =>
      dataAdapter.bulkReclassifyWorkers(monthId, args.ids, args.newArea, args.newVinculo),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workers', monthId] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['approved-overview'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
      qc.invalidateQueries({ queryKey: ['compare'] });
    },
  });
}

export function useSaveSchemaMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (col: SchemaColumn) => dataAdapter.saveSchemaColumn(col),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.schema });
      qc.invalidateQueries({ queryKey: ['workers'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });
}

export function useSaveCatalogMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (item: CatalogItem) => dataAdapter.saveCatalogItem(item),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.catalogs }),
  });
}

export function useSaveApprovedPositionMutation(year: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (item: ApprovedPosition) => dataAdapter.saveApprovedPosition(item),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.approvedPositions(year) });
      qc.invalidateQueries({ queryKey: ['approved-overview', year] });
    },
  });
}

export function useSaveScaleMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (scale: SalaryScale) => dataAdapter.saveSalaryScale(scale),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.scales }),
  });
}

export function useAuditActionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: AuditStatus }) =>
      dataAdapter.updateAuditStatus(ids, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['audit'] });
      qc.invalidateQueries({ queryKey: ['workers'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });
}

export function useSaveDashboardMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (widgets: DashboardWidget[]) => dataAdapter.saveDashboardWidgets(widgets),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.dashboard });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });
}

export function useSaveUserMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AdminUserSaveInput) => dataAdapter.saveUser(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.users });
      qc.invalidateQueries({ queryKey: qk.loginProfiles });
      qc.invalidateQueries({ queryKey: qk.authAudit });
    },
  });
}

export function useSaveSystemUiSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: SystemUiSettings) => dataAdapter.saveSystemUiSettings(settings),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.systemUiSettings });
    },
  });
}

export function useDeleteCatalogMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => dataAdapter.deleteCatalogItem(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.catalogs });
    },
  });
}

export function useCreateBackupMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => dataAdapter.createVerifiedBackupNow(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.backups });
    },
  });
}

export function useMarkNotificationReadMutation(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => dataAdapter.markNotificationRead(notificationId),
    onSuccess: (data) => {
      if (userId) qc.setQueryData(qk.notifications(userId), data);
    },
  });
}

export function useMarkAllNotificationsReadMutation(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => dataAdapter.markAllNotificationsRead(),
    onSuccess: (data) => {
      if (userId) qc.setQueryData(qk.notifications(userId), data);
    },
  });
}

export function useClearNotificationsMutation(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => dataAdapter.clearNotifications(),
    onSuccess: (data) => {
      if (userId) qc.setQueryData(qk.notifications(userId), data);
    },
  });
}

export function useVacacionesQuery() {
  return useQuery({
    queryKey: qk.vacaciones,
    queryFn: () => dataAdapter.listVacaciones(),
  });
}

export function useSaveVacacionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (item: VacationRecord) => dataAdapter.saveVacacion(item),
    onSuccess: (data) => {
      qc.setQueryData(qk.vacaciones, data);
    },
  });
}

export function useDeleteVacacionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => dataAdapter.deleteVacacion(id),
    onSuccess: (data) => {
      qc.setQueryData(qk.vacaciones, data);
    },
  });
}

export function useVacacionPlanesQuery(year?: number) {
  return useQuery({
    queryKey: qk.vacacionPlanes(year),
    queryFn: () => dataAdapter.listVacacionPlanes(year),
  });
}

export function useSaveVacacionPlanMutation(year?: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (plan: VacationPlan) => dataAdapter.saveVacacionPlan(plan),
    onSuccess: (data) => {
      qc.setQueryData(qk.vacacionPlanes(year), data);
      qc.invalidateQueries({ queryKey: ['vacacion-planes'] });
    },
  });
}

export function useDeleteVacacionPlanMutation(year?: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => dataAdapter.deleteVacacionPlan(id, year),
    onSuccess: (data) => {
      qc.setQueryData(qk.vacacionPlanes(year), data);
      qc.invalidateQueries({ queryKey: ['vacacion-planes'] });
    },
  });
}

export function useWorkerExtraProfilesQuery() {
  return useQuery({
    queryKey: qk.workerExtraProfiles,
    queryFn: () => dataAdapter.listWorkerExtraProfiles(),
  });
}

export function useSaveWorkerExtraProfileMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (profile: WorkerExtraProfile) => dataAdapter.saveWorkerExtraProfile(profile),
    onSuccess: (data) => {
      qc.setQueryData(qk.workerExtraProfiles, data);
    },
  });
}

export function useReportTemplatesQuery() {
  return useQuery({
    queryKey: qk.reportTemplates,
    queryFn: () => dataAdapter.listReportTemplates(),
  });
}

export function useSaveReportTemplateMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (item: ReportTemplate) => dataAdapter.saveReportTemplate(item),
    onSuccess: (data) => {
      qc.setQueryData(qk.reportTemplates, data);
    },
  });
}

export function useDeleteReportTemplateMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => dataAdapter.deleteReportTemplate(id),
    onSuccess: (data) => {
      qc.setQueryData(qk.reportTemplates, data);
    },
  });
}

export function useWorkHistorySummaryQuery(ci: string) {
  const cleanCi = ci.trim();
  return useQuery({
    queryKey: qk.workHistory(cleanCi),
    queryFn: () => dataAdapter.getWorkHistorySummary(cleanCi),
    enabled: /^\d{11}$/.test(cleanCi),
  });
}

export function useSaveWorkHistoryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (period: WorkHistoryPeriod) => dataAdapter.saveWorkHistoryPeriod(period),
    onSuccess: (data) => {
      qc.setQueryData(qk.workHistory(data.ci), data);
      qc.invalidateQueries({ queryKey: ['workers'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });
}

export function useDeleteWorkHistoryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ci }: { id: string; ci: string }) =>
      dataAdapter.deleteWorkHistoryPeriod(id, ci),
    onSuccess: (data) => {
      qc.setQueryData(qk.workHistory(data.ci), data);
      qc.invalidateQueries({ queryKey: ['workers'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });
}

