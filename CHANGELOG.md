# Changelog

## Sin publicar

### GestiaRH — Gestión Integral de Recursos Humanos
- **Nuevo nombre e icono**: la aplicación pasa a llamarse GestiaRH en ventana, instalador, documentación e interfaz, conservando el identificador interno y la carpeta de datos para no perder información ni ajustes.
- **Tabla**: tachuela por columna en «Columnas y alineación» (Mostrar | Columna | Fijar | Alineación), sin zona de radios repetida; «Configurar vista de tabla» compacto sin espacio muerto; categoría con nombre completo y escala como «Grupo N» por defecto; encabezado siguiendo el acento elegido.
- **Plantilla y Nómina y formulario**: redistribución orgánica, selección masiva contextual y modal por bloques Persona/Plaza/Importes sin duplicados, con total en vivo fijo en el pie.
- **Correcciones de revisión completa**: Resumen en lenguaje llano y barras por escala, Comparativo bloquea el mismo mes, Auditoría con detalle llano y columnas visibles, Meses con distintivo En uso, Categorías sin duplicados (migración v9) y placeholders según catálogo.
- **Vistas nuevas**: Cumpleaños (hoy, semana y mes desde el carné, con corrección manual), Informes PDF predefinidos y personalizado generados en Rust y listos para imprimir con firmas, y Vacaciones según la norma cubana (30 días por 11 meses, 9,09 %, periodos 30/20/15/10/7 desde día laborable, saldo y plan en PDF).

### Correcciones de revisión completa (8 puntos aprobados)
- **Icono y ejecutables**: nuevo icono propio vectorial y PNG/ICO multiresolución (16, 32, 48 y 256 px) solo con el símbolo (equipo, base de datos y expediente con marca de verificación), sin texto. Ejecutables entregados en el artefacto `gestiarh-windows-installers`: `GestiaRH (portable).exe`, `GestiaRH (setup).exe` (instalador normal ligero) y `GestiaRH (setup sin internet).exe` (compilado con `src-tauri/tauri.webview2.conf.json` en modo `offlineInstaller` con WebView2 integrado y verificación automática de existencia y tamaño mayor al normal en el flujo de CI).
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
