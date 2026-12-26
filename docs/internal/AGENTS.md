# AGENTS.md

## Estándar visual obligatorio de React

* Usar la cabecera compartida de Inicio en AppShell en todas las ventanas de la aplicación. Mantener GESTIÓN, fondo blanco, selección azul clara con subrayado azul, iconos de 19 px de assets/icons/main_navigation y texto elevado un 14 % sin ensancharlo. Repartir el ancho disponible y conservar la adaptación a pantallas estrechas.
* Mantener los 14 botones en el orden de PySide6. Inicio, Clientes, Contactos, Técnicos, Distribuidores, Colaboradores, Cursos, Fórmulas, Almacén, Productos, Materias primas, Pedidos, Ventas y Documentos. Los módulos pendientes se muestran desactivados.
* Basar cada migración en la ventana correspondiente de PySide6. Inicio prescinde del logo corporativo de IREKS.
* Todos los elementos de cada ventana, diálogo y pestaña deben quedar contenidos en el tamaño disponible, tanto maximizada como al redimensionar. No permitir barras de desplazamiento horizontales ni verticales en la ventana. Redistribuir contenido, adaptar densidad, paginar listados o usar pestañas. No ocultar contenido ni recortar controles para pasar la validación.
* Verificar en ventana independiente y en varios tamaños, incluido el mínimo de escritorio de 800 × 600, con datos, estados vacíos y errores. Revisar que no se solapen elementos y que se pueda acceder a todos los controles.

### Sistema visual compartido

* Para acciones de toda la aplicación usar AppButton con action. Para formularios y menús existentes usar ActionButton del mismo archivo, conservando type, permisos, eventos y customIcon si ya existe un icono específico. Ambos comparten data-ui-action. El mapa de iconos Lucide reside en frontend/src/components/AppButton.tsx y la paleta en visual.css. Azul para abrir y consultar, verde para crear, guardar y Excel, ámbar para editar, revisar y ayuda, turquesa para filtros, restablecer y actualizar, violeta para informes, análisis e historial, rojo para eliminar o anular y gris para cerrar u ocultar.
* Usar fondo suave, borde del mismo tono e icono a la izquierda. Reservar el fondo sólido para acción principal, selección y puntero. En compacto se admite ocultar la etiqueta conservando título y nombre accesible. En listados usar ui-list con ui-head ui-list-title integrada y columnas en contraste. En barras de filtros alinear acciones y selector de archivo con etiqueta en línea.

* La fuente de medidas y colores es `frontend/src/visual.css`. Reutilizar sus variables y los componentes de `frontend/src/components`. No redefinir localmente colores, medidas, botones o cabeceras comunes. Las excepciones nuevas requieren aprobación previa. Aislar estilos específicos al módulo activo, incluso cuando otra vista permanece montada.
* Elegir doble panel (catálogo y ficha), superficie completa (Ventas e informes, sin tarjeta exterior) o Dashboard (indicadores y gráficos). Conservar la navegación superior. Las barras de acciones van de lado a lado. Dejar 12 px de margen y separación en el área de trabajo, 6 px en compacto. Paneles blancos con radio de 10 px, borde fino y sombra discreta. Cabeceras integradas de 38 px o 32 px, en mayúsculas, icono de 17 px, estado a la derecha y sin pastilla interior.
* Usar azul para catálogo y consulta, verde para detalle y confirmación, violeta para clasificación, IA y asignación, turquesa para actualizar, rojo para eliminar y errores, ámbar para ayuda y avisos. Segoe UI de 13 px, tablas de 12 a 13 px. Botones de 34 px con icono a la izquierda, radio de 6 px y acción principal sólida. Etiqueta sobre el campo de 32 px. Pestañas planas de 40 px con línea azul de 3 px. Adaptar densidad sin perder controles.
* Listas con filas alternas de 32 px, foco visible y selección azul con banda izquierda. Fijar encabezados y totales. Usar desplazamiento dentro de la lista cuando el conjunto esté completo. Mantener paginación si la API pagina. Conservar ordenación, doble clic, menú contextual, teclado numérico y autoguardado donde procedan.
* Indicadores blancos con sombra inferior de color y sin degradado. Año actual azul y anterior violeta. Mostrar diferencias con signo y dos decimales, verde para aumentos y rojo para descensos. No aplicar decimales a códigos, contadores ni años.
* Comprobar 1366 × 768, 1440 × 900, 1920 × 1080 y el mínimo de 800 × 600. Revisar foco, campos, menús, totales y cambios de módulo. No ocultar desbordamientos para superar la revisión. Documentar los escenarios comprobados y las limitaciones.

### Totales de tablas en toda la aplicación

* Usar `AppTableTotals` de `frontend/src/components` dentro de la tabla o la propiedad `totals` de `AppDataTable`. Fijar la cabecera y la fila TOTAL al desplazar solo el listado. Alinear cada suma con su columna, en negrita, fondo azul o verde suave y borde superior de color.
* Formatear cantidades e importes con dos decimales y formato español. Dejar vacías las columnas no acumulables como precio, tarifa y porcentajes. Mostrar las diferencias con signo, negativas en rojo y positivas en verde. Reservar el violeta para las asignaciones a otros pedidos.
* Sumar todo el conjunto correspondiente, independientemente del orden o desplazamiento. Identificar los totales filtrados como SUBTOTAL. Separar los indicadores complementarios en un pie fijo y distinguir los valores documentados de las recepciones confirmadas.

## Objetivo del proyecto

Modernizar una aplicación desktop Python PySide6/Qt sin romper funcionalidad existente.

Objetivo final:

* mantener la lógica Python existente
* consolidar FastAPI como capa de servicios
* consolidar React como interfaz principal de operación
* mantener PySide6 operativo durante la transición
* reducir progresivamente la dependencia de widgets desktop grandes
* evitar regresiones funcionales durante la migración

Esta aplicación es de uso personal/comercial. No es una aplicación safety-critical. Priorizar avance práctico, estabilidad razonable y reducción de deuda real sobre análisis extensos.

---

## Estado actual

La migración ya dispone de:

* FastAPI operativa
* Frontend React/Vite operativo
* Tests automatizados
* Gates de validación
* Contratos API
* Guardrails de arquitectura
* Varios flujos legacy extraídos desde widgets hacia servicios
* `docs/worklog/progress-log.md` como traspaso corto para retomadas rápidas
* `docs/architecture/migration-roadmap.md` y `docs/architecture/migration-history.md` como contexto cuando aporten decisiones activas

La fase actual NO consiste en crear una arquitectura nueva.

La fase actual consiste en:

* reducir deuda técnica residual con retorno claro
* evitar sobreingeniería
* consolidar React/FastAPI
* mantener PySide6 estable mientras siga existiendo
* preparar el sistema para mantenimiento a largo plazo

---

## Reglas obligatorias

1. No reescribir la aplicación desde cero.
2. No añadir funcionalidad nueva salvo instrucción explícita.
3. No crear endpoints FastAPI nuevos salvo instrucción explícita.
4. No crear pantallas React nuevas salvo instrucción explícita.
5. No cambiar comportamiento funcional sin crear o actualizar tests.
6. No introducir lógica de negocio nueva dentro de widgets PySide6.
7. No usar `Session(engine)` directamente desde archivos UI nuevos o modificados.
8. No importar desde `app/ui`:
   * `sqlmodel`
   * `Session`
   * `select`
   * `engine`
   * `app.core.database`
9. No importar `PySide6` desde `app/services`.
10. No importar `app.ui` desde `app/api`.
11. No incluir nunca en commits:
   * `.env`
   * bases de datos
   * backups
   * exports
   * runtime
   * datos reales
   * credenciales
12. No cambiar contratos API, formato de salida ni comportamiento visible salvo instrucción explícita.
13. Mantener siempre los guardrails arquitectónicos existentes.
14. Antes de tocar un bloque, leer el contexto relevante y declarar qué se va a validar.
15. Usar tests concretos del bloque tocado y, cuando aplique, ejecutar `tests/test_architecture_boundaries.py` si se tocan límites UI/services/API.
16. Evitar refactors amplios sin retorno claro y no degradar la separación UI/services/API.

---

## Modo de trabajo por defecto

El modo por defecto es ejecución pragmática, no consultoría extensa.

Cuando se pida mejorar, refactorizar o limpiar un bloque:

1. Inspeccionar el código.
2. Revisar contexto/histórico relevante.
3. Declarar qué se va a validar.
4. Implementar si el retorno es claro.
5. Añadir tests mínimos relevantes.
6. Ejecutar tests concretos del bloque y gates aplicables.
7. Ejecutar solo los tests/lint/build relacionados.
8. Crear commit si todo pasa.
9. Dejar el worktree limpio.
10. Mantener el alcance pequeño y los cambios revisables.

No generar informes largos salvo petición explícita.
No generar rankings, matrices o análisis P1/P2 salvo petición explícita.
No abrir debates arquitectónicos si el cambio es pequeño, claro y seguro.

---

## Criterio para refactor

Hacer refactor solo si cumple al menos una condición:

* elimina lógica real de negocio u orquestación
* mejora claramente la testabilidad
* reduce riesgo operativo
* simplifica un bloque sustancial
* desbloquea migración hacia servicios/API/React
* reduce dependencia local desktop relevante
* mantiene o mejora claramente la separación UI/services/API

No hacer refactor si:

* solo mueve 10-20 líneas
* solo mueve wrappers de Qt
* solo cambia nombres o estética interna
* crea una capa artificial
* el bloque ya es UI pura
* el beneficio es marginal
* no reduce deuda P1/P2 ni desbloquea migración

Regla práctica:

* No crear un servicio/helper/capa nueva si la extracción no elimina al menos unas 50 líneas de complejidad real o no mejora claramente la testabilidad.

Gates típicos:

* `python -m pytest tests -q` cuando el bloque sea amplio
* `tests/test_architecture_boundaries.py` cuando se toquen límites entre UI, services o API

---

## Dirección arquitectónica

La dirección objetivo es:

```text
React
↓
FastAPI
↓
Services
↓
Repositories
↓
SQLModel
↓
SQLite / PostgreSQL
```
