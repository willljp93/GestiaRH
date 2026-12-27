# Changelog

## 0.5.0 — 2026-12-27

### Paquete completo de ajustes y correcciones (Fases 1 a 6)
- **Lenguaje llano y accesibilidad**: Cero jerga técnica visible; textos amigables en toda la interfaz.
- **Acceso y Ajustes**: Selector de login clásico usuario+contraseña o estilo Windows en Ajustes; scroll completo en Ajustes sin cortes; badge de campanita ampliado y legible; ojito de contraseña estable en un solo icono por campo.
- **Importador Excel Dual**: Soporte para la hoja «FEBRERO 2026» con separadores limpios sin conteos, además del formato viejo con conteos; prellenado de mes detectado y validación obligatoria de periodo en el Paso 1; badges de columna y tipo traducidos al español.
- **Reclasificación masiva y catálogos**: Herramienta transaccional de reclasificación en meses abiertos; **Categorías** con `Código` + `Nombre alternativo` (ocultando etiqueta opcional redundante); nueva pestaña de **Plazas** en Administración.
- **Tabla de datos y autoajuste**: Retirado el botón de exportación Excel de Plantilla/Nómina (consolidado en Administración); autoajuste de columnas por doble clic basado en el promedio de longitud de texto de las celdas (con margen razonable y tope de `380px`); modal amplio de preferencias de columnas y configuración de estilos de encabezado y pie de tabla en Ajustes.
- **Ficha, perfiles y vacantes (v8)**: Persistencia de foto circular, dirección, dos móviles y teléfono fijo entre meses (`worker_profiles`); formulario compacto; bloqueo en vacante (`plaza_ocupada` desmarcada) que limpia automáticamente el carnet, ID de tarjeta, en misión, certificado médico, licencia de maternidad y contactos en UI y Rust; validación estricta de unicidad anual de ID de tarjeta RRHH; **Tarjeta del trabajador** renovada con foto o iniciales y exportación PNG limpia.
- **Pruebas y documentación**: Añadidas pruebas de comportamiento exhaustivas en Rust (`crates/rh-core/src/tests.rs`) para detección de mes, separadores limpios, bloqueo en vacante y perfiles persistentes, junto con `README.md` y `CHANGELOG.md` actualizados.
