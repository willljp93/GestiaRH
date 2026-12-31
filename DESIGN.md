---
name: GestiaRH
description: Gestión Integral de Recursos Humanos de salud en Windows. Fluent UI v9 real, claro/oscuro, acento del sistema automático por defecto y cambiable en Ajustes sin afectar el resto.
colors:
  accent-system: "#0e7490"
  accent-salud: "#0f766e"
  accent-cobalto: "#0067c0"
  accent-clinico: "#15803d"
  accent-ciruela: "#7e22ce"
  accent-grafito: "#334155"
  fondo-claro: "#f3f6f8"
  fondo-oscuro: "#151a1f"
  fondo-solido-oscuro: "#181c20"
  barra-oscura: "rgba(24, 30, 36, alfa-segun-intensidad)"
  barra-clara: "rgba(255, 255, 255, alfa-segun-intensidad)"
typography:
  familia: "Segoe UI Variable, Segoe UI, system-ui"
  titulo-pagina: { fontSize: 24px, fontWeight: 600, lineHeight: 1.3 }
  titulo-seccion: { fontSize: 18px, fontWeight: 600, lineHeight: 1.35 }
  texto: { fontSize: 14px, fontWeight: 400, lineHeight: 1.45 }
  texto-secundario: { fontSize: 13px, fontWeight: 400, lineHeight: 1.4 }
  nota: { fontSize: 12px, fontWeight: 400, lineHeight: 1.4 }
  numeros: "cifras tabulares siempre en tablas e importes"
rounded:
  control: 4px
  tarjeta: 8px
  dialogo: 12px
  pastilla: 999px
spacing:
  escala-base-4: [0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80]
  margen-pagina: 24px
  separacion-tarjetas: 12px
materials:
  cristal-suave: { ventana: "Mica", desenfoque: 14px, saturacion: "140%" }
  cristal-marcado: { ventana: "Acrílico", desenfoque: 24px, saturacion: "140%" }
  desenfocado: { ventana: "Blur", desenfoque: 34px, saturacion: "140%" }
  solido: { ventana: "ninguno", desenfoque: 0px, saturacion: "100%" }
  intensidad: "0-100, defecto 60. Superficie opacidad 1 menos intensidad por 0.82 (1.00 a 0.18); desenfoque segun material e intensidad (suave 10-28px, marcado 16-44px, desenfocado 24-64px). Sin interruptor de fondo solido: es la opcion Solido del material."
components:
  boton-principal: { uso: "una sola acción principal por pantalla o diálogo", alto: 32px, radio: 4px, texto: "verbo claro, frase normal, sin punto final" }
  boton-secundario: { uso: "acciones repetidas o de apoyo (Descargar PDF, Vista previa)", alto: 32px, radio: 4px }
  tarjeta: { radio: 8px, relleno: 16px, material: "cristal según ajuste; sombra o borde, no ambos fuertes" }
  tabla: { fila: 36px, encabezado: "fijo al desplazar, destacado, ordenación indicada", fondo: "siempre legible y opaco; nunca transparentar datos", columnas: "anchos movibles y guardados, texto que se acomoda en líneas según ancho, tooltip si se corta", totales: "pie fijo" }
  aviso: { forma: "pop-up flotante abajo a la derecha, no corre la interfaz", fondo: "color suave y transparente al 38%, texto completo, misma tarjeta leído o sin leer", texto: "español llano, qué pasó y cómo arreglarlo" }
  segmentado: { forma: "pastilla única reutilizable", radio: 999px }
  campo: { etiqueta: "visible siempre, asociada al campo", foco: "solo línea inferior Fluent de acento, sin recuadro" }
---

# GestiaRH — diseño

App Windows de RR. HH. de salud para personal no técnico. Componentes reales Fluent UI v9; nada dibujado a mano si existe componente.

## Materiales: dónde se aplican

- **Ventana**: Mica (cristal suave), Acrílico (cristal marcado) o Mica translúcido (desenfocado) directo con DWM comprobando el resultado, como LanEco; si Windows tiene las transparencias desactivadas o no admite el material, fondo sólido con aviso llano.
- **Fondo de la app**: deja ver el material de la ventana según la intensidad.
- **Barra lateral y barra superior**: translúcidas con desenfoque según intensidad; opacas en sólido.
- **Tarjetas, menús, desplegables, popovers y diálogos**: acrílicos con el desenfoque del material elegido. La clase de material va en `<html>` porque Fluent renderiza menús y diálogos en portales fuera del contenedor.
- **Tablas**: siempre opacas y legibles; el cristal nunca transparenta datos.
- **Reducir transparencias** del sistema o material Sólido: todo fondo sólido, con aviso. No hay interruptor aparte de fondo sólido.

## Qué hacer

- Una acción principal por pantalla; el resto secundario o discreto.
- Textos en español llano, sin jerga (nada de Login, Teal, cebra, px, SQLite).
- Contraste AA en claro y oscuro; estado nunca solo con color.
- Foco de teclado visible; botones de 24px o más; texto que no se corta.
- Acento del sistema automático por defecto; cambiarlo no afecta lo demás.
- Gráficos ECharts: un color por categoría, sin solapes, engranaje de configuración y caja de herramientas; leyenda sin paginar.

## Qué no hacer

- Nada de degradados morados genéricos, tarjetas flotantes sin motivo, iconos emoji, textos de relleno ni radios al azar (aspecto «hecho con IA»).
- No mezclar sistemas visuales: nada Material o Ant dentro de esta app Fluent.
- No transparentar tablas ni datos; no bajar el contraste por el cristal.
- No valores de espacio fuera de la escala base 4.
