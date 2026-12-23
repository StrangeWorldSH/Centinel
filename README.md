# Centinela

Consola web autónoma coordinada por cinco agentes Gemini con permisos explícitos del navegador, freno de emergencia instantáneo con la tecla **Escape** y registro detallado en tiempo real.

## Arquitectura de cinco agentes

Cada ciclo captura un fotograma autorizado y lo procesa en streaming a través de cinco ranuras independientes en el servidor (`server.ts`):

1. **Agente 1 · Visión (`GEMINI_API_KEY_1`)**: Analiza la captura de pantalla actual y resume controles visibles.
2. **Agente 2 · Planificación (`GEMINI_API_KEY_2`)**: Propone la siguiente acción atómica alineada con la instrucción del usuario.
3. **Agente 3 · Seguridad (`GEMINI_API_KEY_3`)**: Verifica riesgos, alcance y permisos antes de ejecutar.
4. **Agente 4 · Ejecución (`GEMINI_API_KEY_4`)**: Calcula las coordenadas normalizadas (`0–1000`) y ejecuta o emite el comando.
5. **Agente 5 · Auditoría (`GEMINI_API_KEY_5`)**: Calcula el avance estimado y escribe la entrada en el registro en tiempo real.

Si no defines claves individuales, los cinco agentes usan automáticamente `GEMINI_API_KEY` como respaldo en el servidor.

## Variables de entorno

Copia `.env.example` a `.env` (nunca subas claves reales al repositorio):

```env
GEMINI_API_KEY=
GEMINI_API_KEY_1=
GEMINI_API_KEY_2=
GEMINI_API_KEY_3=
GEMINI_API_KEY_4=
GEMINI_API_KEY_5=
APP_URL=
```

## Uso local (con los cinco agentes en vivo)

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

- El archivo `.github/workflows/pages.yml` publica la interfaz estática en **GitHub Pages** al hacer push a `main`.
- Para ejecutar llamadas reales a Gemini con las cinco claves en producción, despliega `server.ts` (`npm run build && npm start`) en un servidor Node 22+ configurando las variables de entorno de forma segura.

## Controles de seguridad y permisos

- **Instrucción obligatoria**: ningún agente inicia capturas ni acciones hasta que el usuario escribe una orden y marca la autorización explícita.
- **Permiso real de pantalla**: utiliza `navigator.mediaDevices.getDisplayMedia()` y notificaciones opcionales del navegador.
- **Freno con Escape**: pulsar `Escape` en cualquier momento cancela la solicitud activa, detiene el bucle y registra el estado exacto en el historial descargable (JSON / CSV).
