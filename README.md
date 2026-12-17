# TabIndex — Índice Temático de Pestañas para Chrome

Extensión de Google Chrome (**Manifest V3**, sin paso de compilación) que analiza todas las ventanas y pestañas abiertas, las cataloga automáticamente por tema y genera un **índice interactivo, navegable y exportable**.

## Funcionalidades

- **Escaneo multi-ventana**: lee todas las ventanas y pestañas abiertas de Chrome (excluyendo la propia página de TabIndex).
- **Clasificación híbrida por tema**:
  - **Motor local instantáneo y 100% privado** basado en dominios, palabras clave (español/inglés) en ruta y título, y **reglas personalizadas editables** con máxima prioridad.
  - **Refinamiento opcional con IA** (Google Gemini u OpenAI) con API key guardada únicamente en `chrome.storage.local` y sanitización de query params por defecto.
- **Índice interactivo en página completa + popup rápido**:
  - Tabla de contenidos lateral por tema con conteos y búsqueda en tiempo real.
  - Clic en cualquier enlace para **saltar directamente a esa ventana y pestaña** en Chrome.
  - Filtro por ventana y ordenamiento por cantidad de pestañas o alfabético.
- **Gestor de memoria RAM e inactividad (`⚡ Memoria y RAM`)**:
  - Muestra la **RAM real del equipo** (`chrome.system.memory`) y diferencia pestañas **activas en RAM**, **congeladas** e **hibernadas (`0 MB`)**.
  - Ordena tus pestañas por mayor impacto en RAM (peso estimado del sitio + tiempo sin usar `lastAccessed`).
  - Permite **hibernar pestañas sin cerrarlas** (`chrome.tabs.discard`) de forma individual o masiva (ej. inactivas > 1 hora) para liberar memoria al instante.
- **Exportar a Favoritos (Bookmarks) + Archivar y cerrar (`⭐ Favoritos`)**:
  - Guarda el índice completo o un tema específico en Favoritos de Chrome respetando las carpetas ordenadas por tema.
  - Dos modos: **carpetas fijas `TabIndex/<Tema>`** (fusiona evitando duplicados) o **carpeta fechada por sesión (`TabIndex/<Fecha>/<Tema>`)**.
  - Opción en un clic para **cerrar las pestañas guardadas** (conservando fijadas) y sincronizar con la **Lista de lectura nativa de Chrome**.
- **Bandeja "Leer más tarde" (`📥 Leer más tarde`)**:
  - Envía cualquier pestaña o tema completo a tu bandeja local organizada por tema y cierra las pestañas (**0 MB de RAM**).
  - Filtra por *Pendientes / Leídos*, marca como leído al abrir y sincroniza opcionalmente con **Chrome Reading List** (`chrome.readingList`).
- **Gestor de duplicados**: detecta URLs repetidas (modo normalizado ignorando `utm_*`, `#hash` y `/` final, o modo URL exacta) y permite cerrar todas las copias sobrantes con un clic.
- **Snapshots (instantáneas)**: guarda sesiones completas localmente para inspeccionarlas, reabrir temas completos o exportarlas en cualquier momento.
- **Respeto a grupos manuales y editor de temas**:
  - Detecta tus **Chrome Tab Groups manuales** existentes (por ejemplo un grupo `PERT` de trabajo) y los conserva intactos sin reclasificarlos automáticamente.
  - Permite **crear y editar temas** (nombre, icono, color, dominios y palabras clave), **mover pestañas** de un tema a otro (`↪️`) y renombrar/recolorear tus grupos de Chrome en vivo (`✏️`).
- **Re-análisis selectivo de grupos (`☑` + `🔍 Re-analizar seleccionados`)**:
  - Tilda uno o varios grupos (incluidos tus **Chrome Tab Groups** ya existentes) para volver a analizar sus pestañas con el motor local o IA sin tocar los grupos no tildados.
  - Previsualiza qué pestañas se moverán de grupo, edita los nombres y colores propuestos y aplica los cambios directo en tus Chrome Tab Groups (o solo en TabIndex).
- **Hibernación por grupo (`💤`) y archivo/restauración de grupos (`📦 Grupos guardados`)**:
  - Hiberna un grupo/tema completo en 1 clic sin cerrar sus pestañas para liberar RAM al instante.
  - Archiva cualquier grupo (`📦`) cerrando sus pestañas (0 MB de RAM) y restáuralo cuando quieras en 1 clic como un **Chrome Tab Group** (en la ventana actual o en ventana nueva), con exportación/importación JSON.
- **Drag & Drop y Reorganizador Automático de Ventanas (`🪟 Reorganizar`)**:
  - Arrastra cualquier pestaña del índice (`⋮⋮`) sobre otra tarjeta de tema o sobre la barra lateral para reacomodarlas al instante (con **Deshacer**).
  - Reorganiza automáticamente tus ventanas de Chrome en 1 clic: genera **X ventanas a medida** metiendo los temas que elijas en cada una (con auto-distribución equilibrada), **1 ventana por tema** o **todo en 1 ventana**, creando los **Chrome Tab Groups** con nombre y color y guardando tus distribuciones como plantillas.
- **Chrome Tab Groups automáticos avanzados**: agrupa tus pestañas en Chrome respetando cada ventana o **consolidando cada tema en una sola ventana** (conservando siempre tus grupos manuales), tanto para todos los temas como para un tema individual.
- **Exportación**: copia o descarga el índice en **Markdown (`.md`)**, **HTML navegable autocontenido con buscador offline (`.html`)** o **JSON (`.json`)**.

## Instalación en Chrome

1. Abre Chrome y entra en `chrome://extensions`.
2. Activa el interruptor **Modo de desarrollador** (esquina superior derecha).
3. Haz clic en **Cargar descomprimida** (*Load unpacked*).
4. Selecciona esta carpeta:
   `/datos/repogit/programacion/chrome-extension`
5. (Opcional) Fija **TabIndex** en la barra de herramientas desde el icono de rompecabezas de Chrome.
6. (Opcional) Si deseas incluir ventanas de incógnito en el escaneo, abre **Detalles** en la tarjeta de TabIndex dentro de `chrome://extensions` y activa **Permitir en modo incógnito**.

## Atajo de teclado

- **`Alt + Shift + O`**: abre o enfoca directamente el índice completo de pestañas (editable en `chrome://extensions/shortcuts`).

## Pruebas, validación y empaquetado

Requiere Node.js 20+ (sin dependencias externas):

```bash
npm run check     # Valida manifest.json, sintaxis JS, CSP MV3 y ejecuta todos los tests
npm test          # Ejecuta solo las pruebas unitarias
npm run package   # Genera dist/tabindex-v<version>.zip listo para Chrome Web Store / Releases
```

## Documentación adicional

- [CHANGELOG.md](./CHANGELOG.md): historial de versiones y cambios.
- [PRIVACY.md](./PRIVACY.md): política de privacidad de la extensión.
- CI/CD: el workflow [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) ejecuta automáticamente las validaciones, pruebas y empaquetado `.zip` en cada push/PR, y publica un **GitHub Release** al crear un tag `v*`.
