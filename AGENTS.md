# Directivas de GestionIREKS

Para cualquier trabajo en este repositorio, consulta [las directivas del proyecto](docs/internal/AGENTS.md).

## Interfaz de React

* Aplica el estándar de cabecera compartida de Inicio definido en esas directivas en toda la aplicación.
* Todos los elementos de cada ventana y diálogo deben caber en su tamaño disponible, sin barras de desplazamiento en la ventana, solapamientos ni controles recortados. Adapta la distribución. Permite desplazamiento solo dentro de listados y vistas expresamente autorizadas. Conserva la paginación de los servicios paginados.
* Usa la ventana correspondiente de PySide6 como referencia para la migración. El Dashboard de Inicio se presenta sin el logo de IREKS.

* El estándar visual de docs/internal/AGENTS.md es obligatorio. Reutiliza frontend/src/visual.css y los componentes comunes. Cualquier excepción estética nueva requiere aprobación previa.
