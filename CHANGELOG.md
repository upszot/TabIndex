# Changelog

Todos los cambios relevantes de **TabIndex** se documentan en este archivo.
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto adopta [Versionado Semántico](https://semver.org/lang/es/).

## [1.1.0] - 2026-12-17

### Agregado
- **Re-análisis selectivo de grupos tildados (`🔍 Re-analizar grupos seleccionados`)**:
  - Casillas de selección (`☑`) directamente en cada tarjeta de grupo/tema en *Índice por tema* y barra contextual superior con acciones rápidas (*Re-analizar seleccionados*, *Tildar todos los Grupos Chrome*, *Limpiar selección*).
  - Nuevo módulo puro `src/core/group-reanalyzer.js` que re-evalúa únicamente las pestañas de los grupos tildados (dejando intactos los no seleccionados, como `Pert`).
  - **Modal interactivo de propuesta y vista previa (`#modal-reanalyze`)**:
    - Permite re-analizar con el **motor local** o con **IA (`reanalyzeTabsWithAI`)** enviando contexto del grupo actual para proponer mejores nombres y reubicar pestañas fuera de lugar.
    - Muestra el diff exacto por pestaña (`Grupo origen → Grupo destino` o `Se mantiene`) y permite **editar en línea el nombre y color** de cada grupo resultante antes de aplicar.
    - Dos modos de aplicación: **directamente en Chrome Tab Groups** (`applyReanalysisInChrome`, reutilizando automáticamente cualquier grupo existente del mismo nombre en la ventana destino para no duplicarlo, con opción de consolidar entre ventanas o colapsar) o **solo en el índice de TabIndex**.
- Pruebas unitarias en `tests/group-reanalyzer.test.js` y extensión de `tests/ai-classifier.test.js` (42 pruebas en total).

---

## [1.0.5] - 2026-12-17

### Agregado
- **Hibernar un grupo completo sin cerrar pestañas (`💤`)**:
  - Botón `💤` directamente en la cabecera de cada grupo o tema en *Índice por tema* para hibernar todas sus pestañas en segundo plano (`chrome.tabs.discard`) liberando RAM al instante sin cerrarlas.
  - Badge visual `💤 Hibernado` cuando las pestañas en segundo plano del grupo ya están hibernadas.
- **Archivar, cerrar y restaurar grupos (`📦 Grupos guardados`)**:
  - Botón `📦` en la cabecera de cada grupo/tema + modal de archivado que guarda el grupo con su nombre, color y todas sus URLs en `chrome.storage.local` y cierra sus pestañas en Chrome (respetando fijadas) para liberar 100% de RAM.
  - Nueva vista **`📦 Grupos guardados`** para inspeccionar tus grupos archivados, abrir enlaces sueltos o **restaurar el grupo completo en 1 clic** como un **Chrome Tab Group** con su nombre y color originales (en la ventana actual o en una ventana nueva).
  - Respaldo portable: botones **Exportar respaldo JSON** e **Importar JSON** para migrar o respaldar tus grupos guardados.
- Módulo puro `src/core/saved-groups.js` y pruebas unitarias en `tests/saved-groups.test.js` (39 pruebas en total).

---

## [1.0.4] - 2026-12-17

### Agregado
- **Drag & Drop de pestañas entre temas (`src/index-page/`)**:
  - Arrastra cualquier pestaña del índice desde su tirador `⋮⋮` y suéltala sobre otra tarjeta de tema (expandida o colapsada) o directamente sobre la barra lateral de *Temas detectados*.
  - Los cambios se aplican de inmediato en TabIndex sin alterar Chrome hasta que decidas reorganizar, con botón **Deshacer** en la notificación.
  - Prioridad actualizada en `src/core/categorizer.js` para que las asignaciones manuales por Drag & Drop prevalezcan dentro de TabIndex incluso al mover pestañas hacia o desde un `Grupo Chrome`.
- **Reorganizador Automático de Ventanas (`🪟 Reorganizar`, `src/core/window-planner.js` + `applyWindowPlan`)**:
  - **Modo `X ventanas a medida`**: elige cuántas ventanas crear (1–12), renómbralas si deseas, usa **⚖️ Auto-distribuir equilibrado** y arrastra o selecciona qué temas van en cada ventana (o cuáles dejar sin mover).
  - **Modo `1 ventana por tema`**: separa cada tema seleccionado en su propia ventana dedicada.
  - **Modo `Todo en 1 ventana`**: unifica todos los temas elegidos en una única ventana ordenada.
  - Crea automáticamente **Chrome Tab Groups** con nombre y color por tema dentro de cada ventana (opción de colapsarlos), adopta pestañas sin dejar pestañas vacías y conserva pestañas fijadas y de incógnito de forma segura.
  - **Plantillas guardadas** (`chrome.storage.local`): guarda, carga y elimina tus distribuciones de ventanas favoritas.
- Pruebas unitarias completas del planificador en `tests/window-planner.test.js` y tests de prioridad Drag & Drop en `tests/categorizer.test.js` (35 pruebas en total).

---

## [1.0.3] - 2026-12-17

### Mejorado
- **Claridad visual en tarjetas de temas (`src/index-page/`)**:
  - Ahora cada cabecera de tema muestra de forma destacada **`N pestañas`** junto al título del tema, y **`(M dominios)`** como dato secundario discreto, evitando confusiones entre la cantidad de dominios y el total real de pestañas.
  - Tooltips detallados (`N pestañas en M dominios`) en la barra lateral de temas detectados y en cada tarjeta.

---

## [1.0.2] - 2026-12-17

### Agregado
- **Respeto automático de Chrome Tab Groups manuales (ej. `PERT`)**:
  - TabIndex lee los Tab Groups abiertos en Chrome (`chrome.tabGroups.query`) y conserva las pestañas ya agrupadas manualmente bajo su propio nombre y color, sin reclasificarlas automáticamente ni con IA (configurable desde *Configuración → Temas*).
  - Badge visual `Grupo Chrome` en las tarjetas correspondientes y edición directa del nombre/color del grupo en vivo en Chrome (`chrome.tabGroups.update`).
- **Editor de Temas (`⚙️ Configuración → 🎨 Temas`)**:
  - Permite crear temas nuevos personalizados o editar cualquier tema por defecto (nombre, icono, color de TabGroup, dominios y palabras clave adicionales) y restaurar valores por defecto.
- **Reasignación manual de pestañas (`↪️`)**:
  - Modal rápido en cada fila del índice para mover una pestaña a cualquier tema (solo esa URL o creando una regla para todo su dominio).
- **Modal avanzado de Chrome Tab Groups (`🗂️ Crear Chrome Tab Groups`)**:
  - Permite elegir entre **mantener cada ventana actual** o **consolidar cada tema en una sola ventana** (ideal para respaldar grupos completos con otra extensión de backup).
  - Conserva intactos tus grupos manuales existentes (como `PERT`) por defecto, permite colapsar los grupos creados y crear un Tab Group para un solo tema desde el botón `🗂️` de cada tarjeta.
- Pruebas unitarias adicionales en `tests/categorizer.test.js` y `tests/index-builder.test.js` (30 pruebas en total).

---

## [1.0.1] - 2026-12-17

### Agregado
- **Vista `⚡ Memoria y RAM`**:
  - Monitor en tiempo real de la memoria RAM del sistema (`chrome.system.memory`).
  - Motor heurístico de impacto en RAM (`src/core/memory-estimator.js`) combinando el estado real en Chrome (`discarded`, `frozen`, `audible`, `lastAccessed`) con perfiles de peso por sitio/categoría.
  - Ranking ordenable por **mayor impacto (RAM + inactividad)**, **mayor consumo estimado (MB)** o **más tiempo sin usar**.
  - Acciones de **hibernación sin cerrar** (`chrome.tabs.discard`) individuales y masivas (inactivas > 1 hora o todas salvo actual y fijadas).
- **Exportar a Favoritos (Bookmarks) con cierre opcional (`⭐ Favoritos`)**:
  - Servicio `src/chrome/bookmarks-service.js` con dos modos de organización:
    - **Carpetas fijas por tema (`TabIndex/<Tema>`)**: fusiona y omite URLs ya guardadas para evitar duplicados.
    - **Carpeta fechada por sesión (`TabIndex/<Fecha>/<Tema>`)**: crea una subcarpeta por sesión.
  - Opción en un clic para **cerrar las pestañas guardadas** (respetando pestañas fijadas) y liberar RAM al instante.
- **Bandeja `📥 Leer más tarde` e integración con Chrome Reading List**:
  - Almacén persistente local organizado por tema con filtro *Pendientes / Leídos / Todos* y cierre automático de pestañas al archivar.
  - Sincronización opcional con la Lista de lectura nativa de Chrome (`src/chrome/reading-list-service.js`, `chrome.readingList`).
- **Popup actualizado**: barra de RAM del equipo en tiempo real y accesos directos a Ranking RAM, Favoritos e hibernación de pestañas inactivas (> 30 min).
- **CI/CD y empaquetado**:
  - Workflow `.github/workflows/ci.yml` en GitHub Actions para validar `manifest.json`, sintaxis ESM, CSP de Manifest V3, ejecutar pruebas unitarias, empaquetar `.zip` y publicar GitHub Releases automáticamente en tags `v*`.
  - Scripts `npm run validate`, `npm run package` y `npm run check`.
  - Política de privacidad en `PRIVACY.md` lista para publicación en Chrome Web Store.
  - Pruebas unitarias en `tests/memory-estimator.test.js` y extensión de `tests/index-builder.test.js`.

### Cambiado
- Atajo de teclado predeterminado cambiado de `Alt+Shift+I` a **`Alt+Shift+O`** para evitar conflicto con el formulario nativo de "Informar un problema" de Chrome.
- Agregados permisos `bookmarks`, `readingList` y `system.memory` en `manifest.json` (sin permisos invasivos `<all_urls>`).

---

## [1.0.0] - 2026-12-17

### Agregado
- **Release inicial de TabIndex (Manifest V3)**:
  - Escaneo multi-ventana de todas las pestañas abiertas excluyendo la propia extensión (`src/chrome/tabs-service.js`).
  - Motor de categorización híbrido: clasificación local 100% privada (13 categorías por defecto en `src/core/default-taxonomy.js` + reglas personalizadas editables) y refinamiento opcional con IA (Google Gemini u OpenAI con sanitización de query params y `optional_host_permissions`).
  - Dashboard completo en pestaña dedicada con tabla de contenidos lateral, buscador en tiempo real, filtro por ventana, salto directo a cualquier pestaña/ventana y modo claro/oscuro.
  - Popup de acceso rápido con métricas de ventanas, pestañas, temas y duplicados.
  - Detección y cierre masivo o selectivo de pestañas duplicadas (modo normalizado ignorando `utm_*`, `#hash` y `/` final, o modo URL exacta).
  - Snapshots (instantáneas) locales para guardar, inspeccionar, restaurar y exportar sesiones pasadas.
  - Agrupación automática en **Chrome Tab Groups** por tema y botón de desagrupar.
  - Exportadores a **Markdown (`.md`)**, **HTML navegable autocontenido (`.html`)** y **JSON (`.json`)**.
  - Suite inicial de 21 pruebas unitarias en `tests/`.
