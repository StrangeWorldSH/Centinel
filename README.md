# Centinela

Consola web autónoma preparada para GitHub con un solo motor Gemini que realiza todo el ciclo en cada captura (visión, seguridad, decisión de acción y registro) usando **rotación automática entre cinco claves API** (`GEMINI_API_KEY_1` → `2` → `3` → `4` → `5`). Si la clave activa falla por límite de cuota, error temporal o clave inválida, el servidor cambia automáticamente a la siguiente y reintenta el mismo fotograma sin interrumpir la tarea.

## Variables de entorno

Copia `.env.example` a `.env` en tu servidor (nunca subas claves reales al repositorio):

```env
GEMINI_API_KEY_1=
GEMINI_API_KEY_2=
GEMINI_API_KEY_3=
GEMINI_API_KEY_4=
GEMINI_API_KEY_5=
GEMINI_API_KEY=
APP_URL=
```

## Uso local (con rotación de 5 claves en vivo)

```bash
npm install
npm run build
npm start
```

Para desarrollo:

```bash
npm run dev
```

## Publicación en GitHub

- `.github/workflows/pages.yml` publica la interfaz estática en **GitHub Pages** al hacer push a `main`.
- Para ejecutar llamadas reales a Gemini con failover automático entre las cinco claves, despliega `server.ts` (`npm run build && npm start`) en un entorno Node 22+ configurando las variables de entorno en el servidor.

## Controles de seguridad y permisos

- **Instrucción obligatoria**: el sistema no captura ni actúa hasta que el usuario escribe una orden y marca la autorización explícita.
- **Permiso real de pantalla**: utiliza `navigator.mediaDevices.getDisplayMedia()` y notificaciones opcionales del navegador.
- **Freno con Escape**: pulsar `Escape` en cualquier momento cancela la solicitud activa, detiene el bucle y registra el estado exacto en el historial descargable (JSON / CSV).
