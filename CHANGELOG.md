# Changelog

## Sin publicar

### Paquete prueba CI #132 (2026-12-30)
- **Esquema fijo**: las 32 columnas de William en su orden exacto más **Sexo** visible (orden 27, entre CI y Cargo actual, derivado del carné y exportado; en «Alternar código / nombre» se ve F/M o Femenino/Masculino). Botón **Agregar columna** arriba: importe, número, texto o sí/no, con suma opcional al Total a cobrar; la columna nueva sale en tabla, formulario y exportación.
- **Columnas retiradas**: fuera Plaza, Cert. médico y Lic. maternidad de la app y de la base (migración v13 con copia verificada previa y datos preservados). Cert. médico y Lic. maternidad quedan como valores de Situación laboral; fuera la opción «Plantilla» y Situación laboral puede quedar vacía («Sin situación»). El filtro de Plantilla se queda como **Cubiertas/Vacantes**, apoyado en el interruptor Plaza cubierta.
- **Columnas y alineación**: iconos de alineación correctos y formato por columna **N** negrita, **K** cursiva, **S** subrayado, guardado y aplicado en tabla y en la exportación Excel real.
- **Materiales**: cristal aplicado directo con DWM comprobando el resultado (como LanEco), intensidad con efecto visible amplio y aviso llano si Windows tiene las transparencias desactivadas. Fuera el interruptor «Fondo sólido»: queda la opción Sólido del material.
- **Formulario trabajador compacto**: foto e interruptores en una línea, dos columnas con anchos según contenido, etiquetas en la misma línea en importes/condiciones/docencia y menos desplazamiento.
- **Resumen** solo con filtros Áreas, Escalas, Situación laboral y Categoría, todos a la misma altura; botón **Auditoría** de Plantilla a la misma altura que los desplegables. **Cumpleaños** con tarjetitas que se reacomodan según el espacio. **PDF** del informe personalizado horizontal sale horizontal de verdad.

### Dependencias seguras (2026-12-30)
- Actualizadas las dependencias Rust señaladas por la auditoría: calamine 0.41, rusqlite 0.44 con libsqlite3-sys 0.41, rust_xlsxwriter 0.107; en el árbol quedan quick-xml 0.42 y zip 9.10.1, y zbus 5.19.2/zvariant 5.15.2.
- Sin cambios de comportamiento; importación/exportación Excel y base de datos verificadas con las pruebas del núcleo.

### Fase 3 de auditoría (2026-12-30)
- Contraseñas: parámetros Argon2id fijados en el código (19 MiB, 2 pasadas, 1 hilo, recomendación OWASP; los mismos valores que ya se usaban). Las contraseñas y códigos de recuperación ya guardados siguen funcionando igual, verificado con pruebas.
- Registro diagnóstico local con rotación por tamaño en la carpeta de datos de la aplicación (`logs/gestiarh.log`, 512 KiB y dos copias anteriores): anota solo el evento y el código de error cuando un registro de auditoría no se puede guardar o falla guardar el estado/material de la ventana, sin datos sensibles y sin avisos al usuario. Antes esos fallos se descartaban en silencio.
- Auditoría de dependencias en CI (`cargo audit` + `npm audit` severidad alta o crítica, reportando sin romper por avisos menores): preparada en el workflow; pendiente de que GitHub acepte el cambio de workflow desde la integración (devuelve 403 en `.github/workflows`).
- Releases automáticos por tag: no implementados. La versión sigue en 0.5.0 entre compilaciones y no hay convención de tags, así que un tag no identificaría qué compilación se publica; además exigiría el mismo workflow bloqueado y permisos de escritura. Se retoma cuando haya versión por release o convención de tag por compilación.

### Fase 2 estructural de auditoría (2026-12-30)
- Sin cambios de comportamiento: base de datos dividida en módulos (esquema, migraciones, datos semilla y respaldos) con `synchronous = NORMAL` junto a WAL.
- Cancelación de análisis/importación Excel por trabajo (`job_id`), token de sesión unificado en todos los comandos y rutas de archivo canonicalizadas (con base permitida cuando el llamador la conoce; los diálogos del usuario siguen libres).
- Shell de la interfaz dividido en componentes (barra lateral, barra superior, navegación y menú de texto) y retirada la redirección legacy de la ruta Vacaciones, ya muerta.
- Retirado el crate residual `crates/rh-core` (sin uso: fuera del workspace y sin referencias).


### Auditoría de diseño contra DESIGN.md (2026-12-30)
- Textos sin cortes: importes de Auditoría, compilación legible en la barra lateral, Grupo y cargos en Plantilla, leyenda de la dona sin paginar.
- Informes con una acción principal; Ajustes sin jerga; acento del sistema automático por defecto en DESIGN.md.
- Comparativo con singular/plural, tablas sin espacio muerto, Cumpleaños con una tarjeta vacía y etiqueta de fecha, icono de llave al iniciar sesión.
- Capturas de Respaldos y aviso pop-up en el juego de capturas.
- Materiales aplicados de verdad en ventana, fondo, barras, tarjetas, menús, desplegables y diálogos (antes los portales Fluent quedaban fuera); sólido y reducir transparencias con fondo opaco; tablas legibles. DESIGN.md completo con tokens y medidas reales.

### Paquete prueba CI #106 (2026-12-30)
- **Respaldos**: la última copia manual ya se actualiza al guardar donde elija; nombres y textos breves y profesionales; detalles de la copia a restaurar visibles.
- **Resumen**: «Guardar imagen» de la caja de herramientas guarda de verdad en la aplicación instalada.
- **Columnas y alineación**: arrastrar con el ratón funciona (pointer events), además de las flechas.
- **Auditoría**: ancho de columnas movible de verdad, guardado, con texto que se acomoda según el ancho.
- **Avisos**: notificaciones flotantes que no mueven la interfaz; el historial se mantiene.
- **Diseño**: DESIGN.md de GestiaRH en el repo.

### Paquete prueba CI #103 (2026-12-29)
- **Resumen**: «Guardar imagen» de la caja de herramientas guarda de verdad en la aplicación instalada.
- **Columnas y alineación**: arrastrar filas para ordenar qué columna sale primero (solo ahí, no en los encabezados) y negrita por columna con interruptor; todo guardado. Texto de filas en peso normal.
- **Filtro activo**: la × dentro del filtro en vez de la flecha, fondo suave de acento en todo el control; el botón Auditoría queda como estaba. Campos de entrada sin recuadro de foco: solo la línea inferior.
- **Resumen**: gráficos sin etiquetas solapadas (valores donde caben, escala en horizontal si hay muchos grupos, dona sin encimes), engranaje de configuración por gráfico (valores, colores, orientación, orden y cantidad) y caja de herramientas (guardar imagen, ver datos, acercar, restablecer).
- **Apariencia**: material del fondo y los menús configurable (cristal suave, cristal marcado, desenfocado o sólido) con intensidad; menús y desplegables acrílicos; respaldo sólido si el equipo no lo admite; tablas siempre legibles.
- **Auditoría**: anchos de columna movibles y texto que se acomoda en líneas según el ancho.
- **Respaldos**: copia rápida en la carpeta de la aplicación, copia guardada donde elija el usuario y copias automáticas configurables (al abrir, cada cuánto y cuántas guardar, con borrado de las viejas). Secciones de crear y restaurar separadas, mostrando la última copia de cada tipo sin lista infinita y sin jerga a la vista.
- **Avisos**: tarjeta única con altura automática y texto completo, color suave y transparente, misma tarjeta leída o sin leer y mensajes en lenguaje llano.

### Paquete prueba CI #100 — Fase 2 (2026-12-29)
- **Edad y Sexo** calculados desde el carné, como columnas en Plantilla y datos de la tarjeta.
- **Tarjeta de trabajador configurable**: elegir qué datos se ven y en qué orden, con vista previa al momento.
- **Informe personalizado potente**: columnas de todos los datos (incluidas Edad y Sexo), filtros por área, categoría, situación laboral, escala y plaza, agrupación, orden, totales por grupo y general, orientación del papel y plantillas reutilizables.

### Paquete prueba CI #100 — Fase 1 (2026-12-29)
- **Componentes base**: interruptor segmentado tipo pastilla único en Indicadores, código/nombre, Grupo Número/Romano y alineación; avisos con un solo componente de altura automática (texto completo, sin cortes).
- **Encabezados sin duplicar** en Resumen, Comparativo, Auditoría, Meses, Informes, Cumpleaños y Ajustes; número de compilación junto a la versión.
- **Grupo único** (fuera la columna Romano separada) y **esquema fijo** con candado solo en ID, Nombre y CI: etiqueta y nota editables siempre, el resto editable y eliminable; las etiquetas del esquema mandan en Plantilla.
- **Situación laboral** con Cert. médico y Lic. maternidad en el catálogo y en Indicadores.
- **Plantilla**: fuera el botón Cuadros, filtros «Nombre (código)» con filtro activo marcado y × para limpiar, fila bajo el cursor y seleccionada con acento, fila de grupo fija al desplazar, anchos y Acciones compactos.
- **Administración**: Catálogos como desplegable, Añadir arriba, buscador sobre la tabla a todo el ancho, fuera el acceso a Editar resumen y sección propia **Respaldos** (crear, listar y restaurar) fuera de Zona peligrosa.
- **Resumen** con gráficos por colores y aviso flotante acorde al tema; **Informes** en dos columnas; **Cumpleaños** con clic en el nombre para abrir la tarjeta; Meses y Comparativo en lenguaje llano sin avisos duplicados.

### Paquete de correcciones 2026-12-28 noche
- **Importación legible y catálogos sin duplicados**: paso 1 con resumen llano, diferencia de la columna Z en una frase, avisos agrupados, detalle de columnas cerrado, hoja «Revisar» oculta y sin campos «Auto»; la columna W «G. ELEC» ya no se mapea ni suma y «Condiciones Laborables» se lee como importe, no como carné; los valores de catálogo ya existentes se reutilizan sin crear duplicados.
- **Nombre GestiaRH en todo**: carpeta de datos, base, respaldos, binario, artefactos y paquetes pasan a GestiaRH sin migración de la carpeta anterior, conservando el identificador interno.
- **Administración diseño B y barra superior**: pestañas Datos/Aplicación con subpestañas en la misma fila, «Plazas aprobadas por Área y Cargo» como vista propia en Datos, subtexto de cada vista en la barra superior, tablas ocupando el espacio restante y menú contextual propio de copiar, pegar, cortar y seleccionar todo.
- **Escala y esquema**: Grupo decimal y Romano en columnas separadas con tooltip que alterna, salario reclamado visible, «Antig. años» visible por defecto en Plantilla, tipos del esquema en lenguaje llano y candado solo en columnas base del sistema.
- **Editar/Nuevo trabajador**: una vista por secciones, foto en Persona y plaza, solo Plaza cubierta/vacante y Dirigente, importes anchos agrupados, historial sin entidad/centro con añadir compacto y sin «G. ELEC» ni Plaza duplicada.

### Plan integral por fases (7 puntos) y optimización v12
- **Login y Ajustes**: subtítulo institucional actualizado de «Plantilla Hospitalaria» a **«Gestión Integral de Recursos Humanos»**; retirado el botón de reajuste de consecutivos en Ajustes; selector de color de encabezado y pie de tablas mediante desplegable de colores predefinidos más **«Automático del sistema»** con contraste AA garantizado y tamaños de letra ajustados con controles deslizantes.
- **Catálogos y Escala salarial única**: alta mediante ventana modal en todos los catálogos sin campos junto al botón; columna y edición de `Descripción` en **Áreas**, **Categorías** y **Situación laboral**; **Cargos** sin columna Estado (siempre activos); catálogo **Plazas** retirado manteniendo el pluriempleo entre áreas; cinco nuevas situaciones laborales (`Prestación Económica`, `Prestación Social`, `Subsidio`, `Peritaje`, `Licencia sin Sueldo`); pestaña **Escalas salariales** unificada en una sola vista para los grupos **1 al 32** (`I` a `XXXII`) con salario reclamado editable.
- **Esquema fijo y vistas**: Esquema fijo restringido únicamente a los campos base con candado; renombres aplicados (`ID`, `Nombre y apellidos`, `Categoría`, `Grupo Salarial`, `Área`, `Cond. esp. 1`, `Cond. esp. 2`, `Cond. esp. GB`, `Cond. esp. 3`, `Cond. Lab`, `Pac. Hosp.`, `Cond. Esp`, `Cond. esp. P. Hosp.`, `Cat. Docente A`); añadidas `Cat. Docente B`, `Cat. Docente C` y `Vac. Acumuladas` (entero); eliminado completamente `G. ELEC`; retirada la vista lateral **Vacaciones** conservando el seguimiento mediante la columna `Vac. Acumuladas`.
- **Historial laboral y Resolución 17/2026 MTSS**: nueva sección por persona dentro de Nuevo/Editar trabajador con períodos de inicio y fin mediante selector de fecha (fin vacío si continúa) que fusiona períodos solapados/contiguos y calcula `Antig. años` en formato `años.meses` con detalle legible; cálculo automático de bonificación según tramos de la **Resolución 17/2026 MTSS** para salud propia y operarios/servicios vitales (0 para oficina, vacantes y vínculos no propios), respetando cualquier edición manual en `Antigüedad` y señalando diferencias en **Auditoría**.
- **Optimización de base de datos (v12)**: migración atómica con respaldo verificado previo, claves foráneas reales hacia catálogos y escala salarial conservando las fotos históricas en texto por mes, importes monetarios separados fuera de `fields_json` en `worker_amounts`, índices compuestos para filtros/auditoría/catálogos y comparación verificada mes por mes de plazas, sumas, total, vacantes, pluriempleos y tarjetas.

### Correcciones aprobadas (13 puntos y migración v11)
- **Catálogos**: alta rápida habilitada al escribir (incluyendo código opcional para Categorías y Escala salarial y envío con Enter) con mensajes claros en los seis catálogos; eliminar abre un diálogo de confirmación que indica el elemento y si está en uso por trabajadores o plazas aprobadas.
- **Situación laboral y filtros**: «Vínculo» renombrado a **«Situación laboral»** en toda la interfaz, gráficos y migración de etiquetas guardadas; el filtro incluye todas las opciones (`Plantilla`, `Pluriempleo`, `Contrato Determinado`, `Misión`, `Cert. médico` y `Lic. maternidad`) además de los valores personalizados del catálogo.
- **Pluriempleo entre áreas**: se permite la misma persona y carné en dos plazas de áreas distintas (unicidad `(month_id, ci, plaza, estamento)`), sin que auditoría lo marque como duplicado erróneo, sumando ambas plazas en nómina y sin duplicar personas en Cumpleaños ni Vacaciones.
- **Vacaciones (plan anual y disfrute real)**: nueva tabla `vacaciones_planes` (dos quincenas por trabajador al año separadas entre 5 y 7 meses) y tabla `vacaciones` ampliada con `fecha_fin`, `plan_id`, `periodo_num` y duración flexible (`1..=60` días), manteniendo los registros previos; avisos de coincidencia en la misma área y estado vacío compacto.
- **Cumpleaños, Campanita e Informes**: «Total del mes» muestra todos los cumpleaños con desplazamiento interno y bloques desplegables completos para Calendario y Sin fecha; el panel de la campanita amplía su ancho con salto de línea y desplazamiento; `Informe personalizado` deja de recortarse y la vista previa ajusta cargos largos sin desbordar.
- **Plantilla y Configurar vista de tabla**: el aviso de plazas «Sin clasificar» ahora es descartable y se recuerda por mes; filtros rápidos ajustados al contenido; rueda horizontal activa únicamente sobre el pie de la tabla; ventana **Configurar vista de tabla** rediseñada con bloques diferenciados y **Alternar código / nombre** para Categorías, Escala salarial, Situación laboral, Cargos y Plaza.
- **Foto del trabajador, foco y Tarjeta exportada**: recorte, guardado y visualización real de la foto circular en la ficha del trabajador y persistencia entre meses mediante `worker_profiles`; halo de foco fino con el acento en controles y formularios; **Tarjeta del trabajador** con altura dinámica sin recortes inferiores y foto circular dibujada en la imagen exportada; etiquetas del gráfico circular de Resumen ajustadas para no cortarse.
- **Artefactos de CI separados**: `GestiaRH (portable).exe` se publica en su propio artefacto ligero (`gestiarh-windows-portable`) para descargarlo sin incluir el instalador con WebView2 integrado, mientras `GestiaRH (setup).exe` y `GestiaRH (setup sin internet).exe` permanecen juntos en `gestiarh-windows-installers`.

### GestiaRH — Gestión Integral de Recursos Humanos
- **Nuevo nombre e icono**: la aplicación pasa a llamarse GestiaRH en ventana, instalador, documentación e interfaz, conservando el identificador interno y la carpeta de datos para no perder información ni ajustes.
- **Tabla**: tachuela por columna en «Columnas y alineación» (Mostrar | Columna | Fijar | Alineación), sin zona de radios repetida; «Configurar vista de tabla» compacto sin espacio muerto; categoría con nombre completo y escala como «Grupo N» por defecto; encabezado siguiendo el acento elegido.
- **Plantilla y Nómina y formulario**: redistribución orgánica, selección masiva contextual y modal por bloques Persona/Plaza/Importes sin duplicados, con total en vivo fijo en el pie.
- **Correcciones de revisión completa**: Resumen en lenguaje llano y barras por escala, Comparativo bloquea el mismo mes, Auditoría con detalle llano y columnas visibles, Meses con distintivo En uso, Categorías sin duplicados (migración v9) y placeholders según catálogo.
- **Vistas nuevas**: Cumpleaños (hoy, semana y mes desde el carné, con corrección manual), Informes PDF predefinidos y personalizado generados en Rust y listos para imprimir con firmas, y Vacaciones según la norma cubana (30 días por 11 meses, 9,09 %, periodos 30/20/15/10/7 desde día laborable, saldo y plan en PDF).

### Correcciones de revisión completa (8 puntos aprobados)
- **Icono y ejecutables**: nuevo icono propio vectorial y PNG/ICO multiresolución (16, 32, 48 y 256 px) solo con el símbolo (equipo, base de datos y expediente con marca de verificación), sin texto. Ejecutables entregados en dos artefactos separados: `gestiarh-windows-portable` con `GestiaRH (portable).exe`, y `gestiarh-windows-installers` con `GestiaRH (setup).exe` (instalador normal ligero) y `GestiaRH (setup sin internet).exe` (compilado con `src-tauri/tauri.webview2.conf.json` en modo `offlineInstaller` con WebView2 integrado y verificación automática de existencia y tamaño mayor al normal en el flujo de CI).
- **Categorías y escala salarial**: en Administración el catálogo **Categorías** muestra únicamente `Código | Nombre`; en Plantilla la columna `Cat.` muestra siempre el nombre completo y `Escala salarial` muestra siempre `Grupo N` (migración automática de preferencias guardadas).
- **Plantilla y tabla**: renombrada de «Plantilla y Nómina» a **«Plantilla»** en menú y títulos; retirados `· Importes exactos en CUP` y el filtro redundante `Cargo…`; rueda del mouse desplaza la tabla en horizontal sobre el pie y sobre la barra inferior; aviso con reclasificación en grupo para plazas «Sin clasificar»; modo **Fusionar** repara áreas «Sin clasificar» sin duplicar registros ni perder el número de tarjeta.
- **Informes y PDF**: lista compacta con bloque plegable para el informe personalizado y ventana emergente grande de vista previa (primera página completa con Descargar, Imprimir y Cerrar). Generador PDF corregido en Rust y vista previa web con codificación WinAnsi que conserva la `ñ` y los acentos (`Cumpleaños · Estomatólogos · años`), banda institucional, tablas con filas alternas, paginación y firmas.
- **Ajustes**: tarjetas ajustadas al contenido en el orden 1. Configuración institucional, inicio de sesión y tarjetas; 2. Apariencia y notificaciones; 3. Mi perfil y cuenta.
- **Vacaciones, Cumpleaños e Informes persistentes (migración v10)**: vacaciones, fecha de ingreso, correcciones de cumpleaños y plantillas de informes se guardan en la base de datos con permisos (solo administrador edita vacaciones y fechas; exportar según permiso) y migración única desde el almacenamiento local previo. Cumpleaños incluye calendario mensual y avisos en la campanita el día y 3 días antes; Vacaciones avisa cuando coinciden trabajadores del mismo área.
- **Resumen**: gráfico de masa salarial ordenado numéricamente (`Grupo 4`, `Grupo 5`…) sin números romanos ni «Sin clasificar»; leyenda de composición por vínculo sin etiquetas cortadas.
- **Capturas de prueba**: guion actualizado con el nombre «Plantilla» y nuevas vistas (Informes, vista previa modal, Vacaciones y Cumpleaños) en claro y oscuro con datos ficticios.

### Corrección directa tras revisión de capturas CI #72
- Tarjeta del trabajador: nombre correcto en toda la interfaz, mes y año de la plantilla, categoría con nombre completo una sola vez, escala salarial como «Grupo N» una sola vez y foto circular cuando existe.
- Catálogos: Categorías solo Código + Nombre alternativo; Escala salarial solo Código + Nombre (Grupo 4, Grupo 5…); textos con salto de línea sin cortarse.
- Auditoría: avisos repetidos de valor fuera de catálogo resumidos en una fila con conteo, detalle completo visible y columnas redimensionables con autoajuste por promedio.
- Configurar vista de tabla en ventana amplia con encabezados Mostrar | Columna | Alineación; estilo de encabezado y pie (color, tamaño, negrita, cursiva, conteo y total) en Ajustes, guardado por usuario.
- Formulario de trabajador compacto con foto pequeña, dirección, dos celulares y teléfono fijo, aviso en vivo si el número de tarjeta ya está en uso, plaza seleccionable desde el catálogo Plazas y una sola categoría seleccionable.
- Plaza vacante deshabilita y limpia misión, certificado médico, licencia de maternidad, foto y contactos.

## 0.5.0 — 2026-12-27

### Paquete completo de ajustes y correcciones (Fases 1 a 6)
- **Lenguaje llano y accesibilidad**: Cero jerga técnica visible; textos amigables en toda la interfaz.
- **Acceso y Ajustes**: Selector de login clásico usuario+contraseña o estilo Windows en Ajustes; scroll completo en Ajustes sin cortes; badge de campanita ampliado y legible; ojito de contraseña estable en un solo icono por campo.
- **Importador Excel Dual**: Soporte para la hoja «FEBRERO 2026» con separadores limpios sin conteos, además del formato viejo con conteos; prellenado de mes detectado y validación obligatoria de periodo en el Paso 1; badges de columna y tipo traducidos al español.
- **Reclasificación masiva y catálogos**: Herramienta transaccional de reclasificación en meses abiertos; **Categorías** con `Código` + `Nombre alternativo` (ocultando etiqueta opcional redundante); nueva pestaña de **Plazas** en Administración.
- **Tabla de datos y autoajuste**: Retirado el botón de exportación Excel de Plantilla/Nómina (consolidado en Administración); autoajuste de columnas por doble clic basado en el promedio de longitud de texto de las celdas (con margen razonable y tope de `380px`); modal amplio de preferencias de columnas y configuración de estilos de encabezado y pie de tabla en Ajustes.
- **Ficha, perfiles y vacantes (v8)**: Persistencia de foto circular, dirección, dos móviles y teléfono fijo entre meses (`worker_profiles`); formulario compacto; bloqueo en vacante (`plaza_ocupada` desmarcada) que limpia automáticamente el carnet, ID de tarjeta, en misión, certificado médico, licencia de maternidad y contactos en UI y Rust; validación estricta de unicidad anual de ID de tarjeta RRHH; **Tarjeta del trabajador** renovada con foto o iniciales y exportación PNG limpia.
- **Pruebas y documentación**: Añadidas pruebas de comportamiento exhaustivas en Rust (`crates/rh-core/src/tests.rs`) para detección de mes, separadores limpios, bloqueo en vacante y perfiles persistentes, junto con `README.md` y `CHANGELOG.md` actualizados.
