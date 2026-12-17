# Política de Privacidad — TabIndex

Última actualización: 2026-12-17

**TabIndex — Índice Temático de Pestañas** está diseñada con un enfoque de privacidad local (*local-first*).

## 1. Datos que se procesan
La extensión accede únicamente a los metadatos necesarios del navegador para cumplir su función:
- **Títulos, URLs, favicons y estado de pestañas/ventanas** (`tabs`, `tabGroups`): para clasificar tus pestañas por tema, detectar duplicados, hibernar pestañas inactivas, agruparlas en Tab Groups o saltar a ellas al hacer clic.
- **Memoria del sistema** (`system.memory`): para mostrar el uso general de memoria RAM del equipo en la vista *Memoria y RAM*.
- **Favoritos y Lista de lectura** (`bookmarks`, `readingList`): únicamente cuando el usuario dispara explícitamente la acción de guardar pestañas en Favoritos o en la Lista de lectura de Chrome.
- **Almacenamiento local** (`storage`): guarda en `chrome.storage.local` (exclusivamente en tu dispositivo) tus reglas personalizadas, snapshots, bandeja *Leer más tarde*, preferencias de interfaz y, si decides configurarla, tu API key opcional de IA.

## 2. Envío de datos a terceros
- **Por defecto, TabIndex no envía ningún dato fuera de tu dispositivo** ni incluye analítica, telemetría, rastreadores ni servidores propios.
- **Función opcional de IA**: únicamente si configuras manualmente tu propia API key de Google Gemini u OpenAI y pulsas el botón *"IA"*, la extensión solicita el permiso de host correspondiente (`optional_host_permissions`) y envía solo los títulos y URLs sanitizadas (por defecto sin parámetros de consulta `?token=...` y excluyendo páginas internas `chrome://`) directamente al proveedor elegido por ti.

## 3. Control del usuario
Puedes borrar todos los datos almacenados localmente en cualquier momento eliminando tus snapshots/bandeja desde la extensión o desinstalando TabIndex desde `chrome://extensions`.

## 4. Contacto
Para dudas o reportes relacionados con la privacidad del proyecto, abre un issue en el repositorio oficial:
https://github.com/upszot/TabIndex/issues
