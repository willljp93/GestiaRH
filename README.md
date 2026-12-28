# GestiaRH — Gestión Integral de Recursos Humanos

Aplicación de escritorio Windows profesional, no comercial y bajo licencia **MIT**, orientada a departamentos de Recursos Humanos del sector salud: plantilla y nómina, dashboard configurable, comparativo mensual, auditoría, gestión de meses, importación/exportación Excel real (`.xlsx`) y administración con control de roles.

## Stack cerrado (100% MIT / Apache-2.0)

- **Shell de escritorio**: Tauri 2 (`src-tauri/`)
- **Núcleo de dominio sin UI**: Rust (`crates/rh-core/`) — reutilizable por un futuro cliente Slint
  - SQLite embebido (`rusqlite` bundled) con `PRAGMA foreign_keys = ON`, modo WAL y migraciones versionadas idempotentes (v1 a v10, incluyendo `worker_profiles`, `vacaciones` y `report_templates`)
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
/crates/rh-core      Crate Rust puro sin UI (dominio, SQLite, Excel, auth, auditoría, respaldos)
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
3. **Catálogos y Ficha Personal Persistente (v8)**:
   - Pestaña de **Plazas** añadida a catálogos; **Categorías** configuradas estrictamente con `Código` + `Nombre alternativo`.
   - Ficha del trabajador con foto circular, dirección, dos móviles y teléfono fijo persistidos entre meses y respaldos (`worker_profiles`).
   - Bloqueo en vacante (`plaza_ocupada` desmarcada) que limpia y deshabilita automáticamente el carnet, ID de tarjeta y todos los indicadores especiales en UI y Rust.
   - Unicidad anual blindada para el ID de tarjeta RRHH.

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
- **Plantilla**: tabla agrupable por área u otro campo, desplazamiento horizontal con la rueda sobre el pie y la barra inferior, aviso y reclasificación en grupo para plazas «Sin clasificar», columnas configurables desde la tuerquita, categoría siempre con nombre completo y escala como `Grupo N`, y tarjeta del trabajador exportable como imagen.
- **Auditoría**: diferencias contra la columna Z, carnés faltantes o repetidos, números de tarjeta repetidos y valores fuera de catálogo resumidos por valor con su conteo.
- **Meses**: crear, copiar, cerrar y reabrir meses; los meses cerrados no se editan.
- **Administración** (solo administrador): catálogos (áreas, categorías `Código | Nombre`, escala salarial `Código | Nombre`, vínculos, cargos y plazas), importes de la escala salarial, esquema fijo, usuarios, importar/exportar Excel (con **Fusionar** capaz de reparar áreas «Sin clasificar» sin duplicar) y zona peligrosa con copia de seguridad previa y contraseña.
- **Ajustes**: 1. Configuración institucional, inicio de sesión y tarjetas; 2. Apariencia y notificaciones; 3. Mi perfil y cuenta.

## Datos y seguridad

- Los datos reales viven solo en la PC donde se usa la aplicación; el repositorio y las vistas de prueba usan datos ficticios.
- El dinero se guarda en centavos enteros y el carné como texto de 11 dígitos; una plaza vacante puede no tener persona ni carné.
- Cuadro es un marcador de dirigente dentro de un área, no un área. El número de tarjeta es único dentro del año.
- Importar Excel no cambia la estructura fija: mapea las columnas, reconoce separadores de área y de vínculo, y fusionar no duplica registros ni borra foto, dirección o teléfonos ya guardados.


## GestiaRH: informes, vacaciones y cumpleaños

- **Informes**: lista compacta con bloque plegable para el informe personalizado, modal grande de vista previa (primera página completa con Descargar, Imprimir y Cerrar) y PDF con codificación WinAnsi que conserva la `ñ` y los acentos, banda institucional, tablas con filas alternas, paginación y firmas. Plantillas guardadas en la base de datos.
- **Vacaciones**: persistidas en la base de datos (solo el administrador edita; exportar según permiso) según la norma cubana (30 días naturales por cada 11 meses efectivos, acumulado al 9,09 %, periodos de 30/20/15/10/7 días desde día laborable), con aviso de coincidencias en la misma área y plan en PDF.
- **Cumpleaños**: hoy, próximos 3 días y calendario mensual desde el carné (con correcciones guardadas en la base de datos), avisos en la campanita el mismo día y 3 días antes, y PDF del mes en tabla `Día | Nombre | Área | Cumple`.
- **Ejecutables Windows**: `GestiaRH (portable).exe` (ejecutable directo sin instalar), `GestiaRH (setup).exe` (instalador ligero; descarga WebView2 si falta en el equipo) y `GestiaRH (setup sin internet).exe` (instalador con WebView2 integrado, pensado para equipos sin acceso a internet). El identificador interno (`cu.rhsalud.desktop`) y la carpeta de datos se conservan sin cambios.
