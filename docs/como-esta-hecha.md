# Cómo está hecha GestiaRH

## 1. Separación estricta UI vs. Dominio

La regla arquitectónica principal es que **JavaScript nunca escribe SQL ni contiene reglas de negocio definitivas**:

1. `crates/gestiarh-core` concentra la validación de dinero en centavos (`i64`), el parser cubano (`4.500` → `450_000` centavos), la validación de `CI` de 11 dígitos, las migraciones versionadas de SQLite, la autenticación con **Argon2id**, el motor de auditoría, el comparativo mensual por `(ci, plaza)`, los cálculos SQL del Dashboard y la importación/exportación real de archivos `.xlsx`.
2. `src-tauri` actúa como adaptador liviano de Tauri 2: expone más de 40 comandos `#[tauri::command]`, gestiona el estado de la sesión activa (`AppState`), verifica tokens y permisos antes de cada acción y delega en `gestiarh-core`.
3. Gracias a que `gestiarh-core` no depende de ninguna librería de ventana ni UI, un cliente futuro escrito en **Slint** podrá reutilizar el mismo núcleo sin reescribir la lógica ni las pruebas.

## 2. Integridad financiera, Pluriempleo y auditoría

- Cada importe monetario se guarda en centavos enteros (`i64`) en `worker_amounts` fuera de `fields_json` (desde la migración `v12`), manteniendo claves foráneas opcionales a `catalogs` y `salary_scales` junto a las fotos históricas de nombre en cada mes. Se evita cualquier aritmética en coma flotante dentro del dominio.
- La unicidad de trabajadores en un mes es compuesta por **`(month_id, ci, plaza, estamento)`** mediante el índice único parcial `idx_workers_month_ci_plaza_area WHERE trim(ci) <> ''` (migración `v11`), permitiendo pluriempleo entre áreas distintas y múltiples plazas vacantes sin CI. La unicidad de `id_tarjeta` se controla por año y la lectura de filas (`load_month_workers`) hace `LEFT JOIN worker_profiles` para heredar foto, dirección y teléfonos entre meses. El candado del esquema fijo es solo de las columnas base (`locked_base = 1`): Rust rechaza cambiar su estructura o eliminarlas y solo permite orden, visibilidad, ancho y exportación; `Provisional R/S` y las columnas propias se editan completas y una columna nueva nunca nace con candado.
- Las columnas ocultas o sin encabezado del formato `FEBRERO` (`SIUM`, `A.S. DOC`, `Cond. esp. P. Hosp.`, `I–L`, `R`, `S`, `Cat. Docente B`, `Cat. Docente C`) participan igualmente del cálculo del total mediante el modo posicional (y el modo por encabezados exige cobertura monetaria completa antes de activarse); `G. ELEC` (columna W) fue retirado completamente: no se mapea, no suma, no se ofrece en el mapeo detectado y la importación de esquema no lo recrea. La columna M «Condiciones Laboreables» y la N «Condiciones / Especiales» son dinero aunque la celda traiga texto; el carné se detecta por palabra completa («condiciones» contiene «ci»). Los catálogos se reutilizan por código, etiqueta o nombre alternativo sin acentos ni puntuación (sin duplicados tipo «A-2»), también al dar de alta a mano y al enlazar las claves del trabajador. Solo `"X1"` normaliza a `"XI"`; el grupo válido `"X"` se mantiene intacto.
- El asistente verifica el `SHA-256` del archivo analizado antes de confirmar (`expected_file_sha256`), ejecuta la importación multi-hoja en una sola transacción con respaldo previo único y conserva en estrategia `merge` los `id_tarjeta`, las vacantes y los hallazgos `applied`/`ignored`.
- La columna `Z` del Excel jamás se importa como valor fijo; al exportar se emiten fórmulas `=SUM(...)` horizontales/verticales con resultados cacheados y columnas ocultas respetando `!visible`.
- Todo valor monetario inválido genera un hallazgo en `audit_items` y aparece en `rowErrors` durante la vista previa; nunca se reemplaza silenciosamente por `0`.

## 3. Seguridad, sesiones, instancia única y Zona de Peligro

- **Arranque limpio**: si la tabla `users` está vacía, la pantalla de acceso ejecuta `check_first_run` → `bootstrap_admin` para crear el primer Administrador. No existen contraseñas ni usuarios por defecto en el código.
- **Argon2id + códigos de un solo uso**: tanto contraseñas como códigos de recuperación (`XXXXX-XXXXX-XXXXX-XXXXX`) se almacenan únicamente como hash Argon2id. Tras usar un código de recuperación se cerrarán las sesiones activas y se genera inmediatamente un nuevo código que se muestra una sola vez.
- **Sesiones, hash y bloqueo temporal (migración `v3`)**: cada sesión genera un token aleatorio de 32 bytes con expiración de 12 horas; SQLite almacena únicamente su hash **SHA-256** (`sessions.token_hash`). Los intentos fallidos en login y recuperación se controlan en `auth_rate_limits` con bloqueo temporal progresivo (5 fallos → 30 s, hasta 900 s máx., nunca permanente). El cambio de contraseña invalida las demás sesiones activas y borra `must_change_password` (que mientras esté activo bloquea todos los comandos protegidos en Rust y la navegación en UI). Todas las acciones sensibles quedan registradas en `auth_audit_logs` sin secretos en texto plano.
- **Protección de cierre e instancia única**: Tauri utiliza `tauri-plugin-single-instance` para evitar aperturas concurrentes sobre el mismo SQLite, y Rust exige frase de confirmación escrita (`ELIMINAR MES`, `VACIAR MES`, `RESTABLECER BASE`) e inmutabilidad estricta en meses cerrados.

## 4. Respaldos verificados y restauración

Antes de vaciar un mes, eliminar un mes, reimportar hojas, restaurar un respaldo o restablecer la base completa, `create_verified_backup`:

1. Ejecuta `VACUUM INTO` hacia `%LOCALAPPDATA%\GestiaRH\backups\`.
2. Abre la copia y ejecuta `PRAGMA integrity_check;`.
3. Comprueba que existan todas las tablas centrales y que el `COUNT(*)` de cada una coincida exactamente con la base origen.
4. Calcula el hash **SHA-256** del respaldo verificado y registra el evento en `backups_log`.

La restauración guiada (`cmd_restore_backup` en Zona Peligrosa) valida existencia, hash SHA-256 opcional, integridad SQLite y tablas base; crea un respaldo previo de seguridad; ejecuta intercambio seguro con reversión ante fallos (`std::mem::replace` + WAL checkpoint + reemplazo de archivos laterales `-wal`/`-shm`); reabre/migra la BD y revoca todas las sesiones activas.

## 5. Diseño Windows 11 con Fluent UI v9

- Construido íntegramente con **Fluent UI React v9** (`FluentProvider`, `makeStyles`/Griffel, tokens semánticos), sin Tailwind, sin shadcn y sin fuentes externas (solo tipografías locales del sistema).
- Soporta modo claro, oscuro y seguimiento en vivo del sistema operativo (`prefers-color-scheme`), detección real de acento nativo (`AccentColor`), paletas seleccionables y preferencias visuales aisladas por usuario (`visualPrefsByUser`).
- Incluye efecto **Mica/Acrylic** en barra lateral, cabecera, modales y notificaciones con interruptor para **Reducir transparencias**.
- La tabla `DataTable` reutilizable usa `@tanstack/react-table` y virtualización real con `@tanstack/react-virtual`, conectada en Tauri a paginación, ordenación en servidor (`sortBy`/`sortDir`), selección multi-página (`filteredIds`), búsqueda completa y subtotales del mes en SQLite.
- En CI, el job paralelo `ui-screenshots` ejecuta Playwright sobre la vista previa web con datos 100% ficticios (`mockData.ts`) para generar 24 capturas PNG (en temas oscuro y claro) y subirlas como artefacto `gestiarh-ui-screenshots` sin alterar comportamiento, seguridad ni datos reales.


## 6. Estrategia de despliegue futuro

- **Local** (actual): SQLite embebido en `%LOCALAPPDATA%`.
- **Principal / Cliente**: nodo principal único con SQLite WAL y clientes autenticados por red local.
- **SQL externo (PostgreSQL)**: nueva implementación del almacenamiento detrás de los modelos de `gestiarh-core`.


## GestiaRH: informes, cumpleaños, historial laboral y migraciones v10–v12

- **Generador PDF (`crates/gestiarh-core/src/pdf.rs`)**: codificación WinAnsi con escapes octales (`\ooo`) para emitir archivos ASCII seguros con `xref` exacto conservando `ñ`, acentos y signos españoles (`Cumpleaños · Estomatólogos · años`), banda institucional, tablas con encabezados `TH|`, filas alternas, firmas y paginación `Página X de Y · GestiaRH`.
- **Historial laboral y Resolución 17/2026 MTSS (`worker_work_history`, `audit.rs`)**: almacena períodos laborales por carné (`fecha_inicio`, `fecha_fin` opcional para vínculos activos, `entidad`, `cargo`), fusiona intervalos solapados/contiguos para calcular `años.meses` en `antig_anios` y evalúa la bonificación correspondiente según tramo y categoría en `compute_res17_antiguedad_cents`, conservando ediciones manuales y emitiendo hallazgos `antiguedad_mismatch` aplicables en **Auditoría**.
- **Persistencia SQLite (`v9`, `v10`, `v11` y `v12`)**:
  - `report_templates` y columnas `fecha_nacimiento` / `fecha_ingreso` en `worker_profiles`.
  - Migración `v12`: crea respaldo verificado previo en `open_database`, reconstruye `workers` en una sola transacción con claves foráneas hacia `catalogs` y `salary_scales` (conservando fotos históricas en texto), separa todos los importes monetarios fuera de `fields_json` hacia `worker_amounts`, retira `G. ELEC` y el catálogo `plazas`, unifica la escala salarial de los grupos 1 al 32, agrega `cat_docente_b`, `cat_docente_c` y `vac_acumuladas`, añade los índices compuestos (`idx_catalogs_key_code`, `idx_workers_month_estamento`, `idx_workers_month_vinculo`, `idx_workers_month_categoria`, `idx_audit_month_status`) y valida `PRAGMA foreign_key_check` e invariantes mes a mes antes de confirmar.
  - `get_catalog_usage` consulta `workers` y `approved_positions` antes de permitir eliminar un elemento de catálogo y se reutiliza desde `delete_catalog_item`.
- **Icono y ejecutables**: icono vectorial puro (equipo, base de datos y expediente con verificación, sin texto) rasterizado a `16`, `32`, `48` y `256 px` en `icon.ico` y PNG correspondientes. El flujo de CI entrega `GestiaRH (portable).exe` en el artefacto ligero `gestiarh-windows-portable`, y `GestiaRH (setup).exe` junto a `GestiaRH (setup sin internet).exe` (segunda compilación con `src-tauri/tauri.webview2.conf.json`, modo `offlineInstaller` de Tauri, comprobando que exista y supere en más de 80 MB al instalador normal) en `gestiarh-windows-installers`, manteniendo `cu.rhsalud.desktop`.
