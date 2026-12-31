# GestiaRH — Gestión Integral de Recursos Humanos

Aplicación de escritorio Windows profesional, no comercial y bajo licencia **MIT**, orientada a departamentos de Recursos Humanos del sector salud: plantilla y nómina, dashboard configurable, comparativo mensual, auditoría, gestión de meses, importación/exportación Excel real (`.xlsx`) y administración con control de roles.

## Stack cerrado (100% MIT / Apache-2.0)

- **Shell de escritorio**: Tauri 2 (`src-tauri/`)
- **Núcleo de dominio sin UI**: Rust (`crates/gestiarh-core/`) — reutilizable por un futuro cliente Slint
  - SQLite embebido (`rusqlite` bundled) con `PRAGMA foreign_keys = ON`, modo WAL y migraciones versionadas idempotentes (v1 a v12, incluyendo `worker_profiles`, `worker_work_history`, `worker_amounts`, `report_templates` y relaciones hacia catálogos y escala salarial)
  - Excel lectura real (`calamine`) y escritura real (`rust_xlsxwriter`) con soporte dual (hoja `FEBRERO 2026` con separadores limpios y formato heredado)
  - Autenticación Argon2id, sesiones con expiración (`sessions`), códigos de recuperación de un solo uso con regeneración automática y bitácora `auth_audit_logs`
- **Interfaz**: React 19 + TypeScript + Vite
  - Fluent UI React v9 + Fluent Icons
  - TanStack Table + TanStack Virtual + TanStack Query
  - ECharts modular (`echarts/core`)
  - Zustand + React Hook Form + Zod
  - Localización `Intl.NumberFormat` / `Intl.DateTimeFormat` y acento/tema reactivo al sistema operativo Windows 11

## Estructura del repositorio

```text
/src                 Frontend React 19 + Fluent UI v9
/src-tauri           Comandos IPC Tauri 2, estado de sesión y configuración de bundle Windows
/crates/gestiarh-core      Crate Rust puro sin UI (dominio, SQLite, Excel, auth, auditoría, respaldos)
/public              Insignia oficial circular (SVG, PNG y vista previa)
/docs                Documentación en español («cómo está hecha»)
/.github/workflows   CI/CD en windows-latest con artefactos NSIS y portable
```

## Funcionalidades y mejoras recientes (v0.5.0)

1. **Lenguaje llano y accesibilidad**:
   - Interfaz redactada completamente en español llano para usuarios sin informática (sin menciones a `SQLite`, `SQL`, `SHA-256`, `Argon2id`, `Tauri`, `Rust`, `Fluent`, etc.).
   - Estilo de inicio elegible en **Ajustes** entre el login clásico (usuario y contraseña) y el estilo Windows (tarjetas de perfiles con avatar).
2. **Importador Excel Dual y Reclasificación Masiva**:
   - Soporte simultáneo para el libro arreglado por William (`FEBRERO 2026` con separadores de Área y Vínculo limpios sin conteos) y formato heredado con sufijos de conteo `(N)`.
   - Detección automática del mes y validación estricta en el Paso 1; herramienta de reclasificación masiva transaccional en meses abiertos.
3. **Catálogos, Escala 1–32 y Ficha Personal Persistente**:
   - Alta de elementos en todos los catálogos mediante ventana emergente; **Áreas**, **Categorías** y **Situación laboral** con `Descripción`, **Cargos** siempre activos sin columna Estado, **Situación laboral** ampliada (`Prestación Económica`, `Prestación Social`, `Subsidio`, `Peritaje`, `Licencia sin Sueldo`), catálogo **Plazas** retirado sin afectar el pluriempleo entre áreas, y **Escala salarial** unificada de los grupos 1 al 32 (`I` a `XXXII`).
   - Ficha del trabajador con foto circular recortable, dirección, dos móviles y teléfono fijo persistidos entre meses (`worker_profiles`), **Historial laboral por persona** con fechas inicio/fin y total `años.meses` en `Antig. años`, y cálculo automático de **Antigüedad** según la **Resolución 17/2026 MTSS** conservando siempre las ediciones manuales para revisión en **Auditoría**.
   - Bloqueo en vacante (`plaza_ocupada` desmarcada) que limpia y deshabilita automáticamente el carnet, ID de tarjeta y todos los indicadores especiales en UI y Rust.
   - Unicidad anual blindada para el ID de tarjeta RRHH.


## Regla de componentes (no dibujado a mano)

Todo control repetido se hace una sola vez como componente reutilizable y se usa en
toda la app: avisos con `AvisoCard`, interruptores con `SegmentedControl` (pastilla),
y así con tarjetas, filtros y diálogos. Nada de copiar el mismo bloque con estilos
a mano en cada vista; si falta un componente, se crea en `src/components/` y se
reutiliza. Textos siempre en lenguaje llano.

## Requisitos, desarrollo y pruebas

- **Requisitos de ejecución (Windows)**: Windows 11 (x64) y Microsoft Edge WebView2 Runtime.
- **Requisitos de compilación**: Node.js 22+, npm y toolchain Rust estable (`rustfmt`, `clippy`, MSVC + Windows SDK para Tauri 2).

```bash
# Frontend
npm ci --no-audit --no-fund
npm run lint
npm run build
npm run dev

# Núcleo Rust y paquete Windows (en Windows / entorno con toolchain Rust)
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --locked
npx --yes @tauri-apps/cli@2 build -- --locked
```


## Uso diario

- **Resumen**: totales del mes, avisos y gráficos configurables.
- **Plantilla**: tabla agrupable por área u otro campo, desplazamiento horizontal con la rueda sobre el pie de la tabla, aviso descartable por mes para plazas «Sin clasificar», filtros rápidos ajustados al contenido (incluyendo todas las opciones de **Situación laboral**), columnas actualizadas (`ID`, `Nombre y apellidos`, `Categoría`, `Grupo Salarial`, `Área`, `Cond. esp. *`, `Cat. Docente A/B/C`, `Vac. Acumuladas` y `Antig. años` en formato `años.meses` con detalle emergente), ventana **Configurar vista de tabla** con **Alternar código / nombre** para categorías, escala salarial, situación laboral, cargos y Sexo (F/M o Femenino/Masculino), formato por columna N/K/S guardado y exportado a Excel, y filtro **Cubiertas/Vacantes**, y tarjeta del trabajador exportable como imagen con altura ajustada y foto circular.
- **Auditoría**: diferencias contra la columna Z, diferencias en bonificación de antigüedad respecto al historial laboral (Resolución 17/2026 MTSS) sin sobrescribir cambios manuales, carnés faltantes o repetidos en la misma plaza y área, números de tarjeta repetidos y valores fuera de catálogo resumidos por valor con su conteo.
- **Meses**: crear, copiar, cerrar y reabrir meses; los meses cerrados no se editan.
- **Administración** (solo administrador): catálogos (áreas, categorías `Código | Nombre | Descripción`, **Escala salarial única** grupos 1 al 32 con importe editable, **Situación laboral** con `Descripción` y cargos sin estado) con alta por modal y confirmación detallada al eliminar, esquema fijo con las 32 columnas en orden exacto más Sexo visible tras el CI, botón **Agregar columna** (importe/número/texto/sí-no, suma opcional al Total), candado solo en ID/Nombre/CI y el resto editable; Plaza, Cert. médico y Lic. maternidad retiradas (estas dos viven en Situación laboral, que puede quedar vacía y ya no ofrece «Plantilla»), usuarios, importar/exportar Excel (con **Fusionar** capaz de reparar áreas «Sin clasificar» sin duplicar) y zona peligrosa con copia de seguridad previa y contraseña.
- **Ajustes**: 1. Configuración institucional (`Gestión Integral de Recursos Humanos`), inicio de sesión, tarjetas y colores/tamaños de encabezado y pie de tabla mediante desplegable con «Automático del sistema» y deslizadores; 2. Apariencia y notificaciones; 3. Mi perfil y cuenta.

## Datos y seguridad

- Los datos reales viven solo en la PC donde se usa la aplicación; el repositorio y las vistas de prueba usan datos ficticios.
- El dinero se guarda en centavos enteros en `worker_amounts` fuera de `fields_json` y el carné como texto de 11 dígitos; una plaza vacante puede no tener persona ni carné.
- Cuadro es un marcador de dirigente dentro de un área, no un área. El número de tarjeta es único dentro del año.
- Se admite **pluriempleo entre áreas distintas**: una misma persona y carné puede ocupar dos plazas en áreas diferentes sin que auditoría lo marque como duplicado erróneo; la nómina suma ambas plazas y Cumpleaños no duplica a la persona.
- Importar Excel no cambia la estructura fija: mapea las columnas (M «Condiciones Laboreables» es dinero, nunca carné; W «G. ELEC» no se importa), reconoce separadores de área y de situación laboral, reutiliza los catálogos existentes por código, nombre o nombre alternativo sin crear duplicados tipo «A-2», y fusionar no duplica registros ni borra foto, dirección o teléfonos ya guardados.


## GestiaRH: informes y cumpleaños

- **Informes**: lista compacta con bloque plegable desplegable sin recortes para el informe personalizado, modal grande de vista previa (primera página completa con ajuste de texto en cargos largos, Descargar, Imprimir y Cerrar) y PDF vertical u horizontal según se elija, con codificación WinAnsi que conserva la `ñ` y los acentos, banda institucional, tablas con filas alternas, paginación y firmas. Plantillas guardadas en la base de datos.
- **Cumpleaños**: hoy, próximos 3 días, «Total del mes» con desplazamiento interno para mostrar todos los registros sin duplicar personas con pluriempleo, y bloques desplegables claros para Calendario y Sin fecha; avisos en la campanita (con ancho y salto de línea ajustados) el mismo día y 3 días antes, y PDF del mes en tabla `Día | Nombre | Área | Cumple`.
- **Ejecutables Windows**: artefacto separado `gestiarh-windows-portable` con `GestiaRH (portable).exe` (ejecutable directo y ligero sin instalar), y artefacto `gestiarh-windows-installers` con `GestiaRH (setup).exe` (instalador ligero; descarga WebView2 si falta en el equipo) y `GestiaRH (setup sin internet).exe` (instalador con WebView2 integrado, pensado para equipos sin acceso a internet). El identificador interno (`cu.rhsalud.desktop`) se conserva sin cambios; la carpeta de datos es `%LOCALAPPDATA%\GestiaRH\` con `gestiarh.sqlite` y respaldos `gestiarh_backup_*.sqlite`, sin migración desde la carpeta anterior.
