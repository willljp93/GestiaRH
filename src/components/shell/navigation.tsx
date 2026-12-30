import {
  ArrowTrendingLinesRegular,
  BoardRegular,
  CalendarMonthRegular,
  PeopleTeamRegular,
  SettingsRegular,
  ShieldCheckmarkRegular,
  WrenchRegular,
} from '@fluentui/react-icons';
import type { NavRoute } from '../../store/useAppStore';

export interface NavItem {
  key: NavRoute;
  label: string;
  icon: React.ReactElement;
  adminOnly?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Resumen', icon: <BoardRegular fontSize={18} /> },
  { key: 'plantilla', label: 'Plantilla', icon: <PeopleTeamRegular fontSize={18} /> },
  { key: 'comparativo', label: 'Comparativo', icon: <ArrowTrendingLinesRegular fontSize={18} /> },
  { key: 'auditoria', label: 'Auditoría', icon: <ShieldCheckmarkRegular fontSize={18} /> },
  { key: 'meses', label: 'Meses', icon: <CalendarMonthRegular fontSize={18} /> },
  { key: 'informes', label: 'Informes', icon: <BoardRegular fontSize={18} /> },
  { key: 'cumpleanos', label: 'Cumpleaños', icon: <PeopleTeamRegular fontSize={18} /> },
  { key: 'administracion', label: 'Administración', icon: <WrenchRegular fontSize={18} />, adminOnly: true },
  { key: 'settings', label: 'Ajustes', icon: <SettingsRegular fontSize={18} /> },
];


export const VIEW_META: Record<NavRoute, { label: string; subtext: string }> = {
  dashboard: { label: 'Resumen', subtext: 'Plantilla, vacantes y nómina del mes en un vistazo' },
  plantilla: { label: 'Plantilla', subtext: 'Trabajadores del mes, plazas cubiertas y vacantes' },
  comparativo: { label: 'Comparativo', subtext: 'Cambios de plantilla y nómina entre meses' },
  auditoria: { label: 'Auditoría', subtext: 'Avisos y diferencias por revisar en los datos' },
  meses: { label: 'Meses', subtext: 'Periodos de trabajo, apertura y cierre de meses' },
  informes: { label: 'Informes', subtext: 'Reportes y documentos para imprimir o guardar' },
  cumpleanos: { label: 'Cumpleaños', subtext: 'Cumpleaños de los trabajadores por fecha' },
  administracion: { label: 'Administración', subtext: 'Catálogos, plazas aprobadas, esquema, usuarios e importación' },
  settings: { label: 'Ajustes', subtext: 'Apariencia, perfil y preferencias de la aplicación' },
};
