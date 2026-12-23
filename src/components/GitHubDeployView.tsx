import { useState } from "react";
import { Check, Copy, ExternalLink, Lock, Terminal } from "lucide-react";

const ENV_BLOCK = `GEMINI_API_KEY_1="tu_clave_agente_1"
GEMINI_API_KEY_2="tu_clave_agente_2"
GEMINI_API_KEY_3="tu_clave_agente_3"
GEMINI_API_KEY_4="tu_clave_agente_4"
GEMINI_API_KEY_5="tu_clave_agente_5"
GEMINI_API_KEY="respaldo_opcional"`;

const RUN_BLOCK = `git clone https://github.com/tu-usuario/centinela.git
cd centinela
npm install
npm run build
npm start`;

export function GitHubDeployView() {
  const [copiedKey, setCopiedKey] = useState<"env" | "run" | null>(null);

  const handleCopy = async (kind: "env" | "run", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-lg font-semibold text-slate-900">Despliegue y ejecución desde GitHub</h2>
        <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
          El proyecto incluye el flujo de compilación para GitHub Pages (<code className="font-mono text-xs">.github/workflows/pages.yml</code>) y un servidor Express que usa una sola llamada a Gemini por fotograma con rotación automática entre cinco claves de respaldo, sin exponerlas en el navegador.
        </p>

        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">01. GitHub Pages (interfaz estática)</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Al subir el repositorio a GitHub, la acción incluida compila la interfaz con Vite y la publica automáticamente. Permite revisar permisos, explorar el entorno interactivo, consultar el registro y detener tareas con <kbd className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-100 border border-slate-200 rounded">Escape</kbd>.
            </p>
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">02. Servidor completo (rotación de 5 claves)</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Para activar las llamadas en vivo con failover automático (<code className="font-mono text-xs">Clave 1 → 2 → 3 → 4 → 5</code>), ejecuta <code className="font-mono text-xs">npm start</code> en tu equipo, VPS o Cloud Run definiendo las variables de entorno del servidor (o GitHub Secrets).
            </p>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-semibold text-slate-900">Variables de entorno en orden de rotación</h3>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          Copia <code className="font-mono text-xs">.env.example</code> a <code className="font-mono text-xs">.env</code> en tu servidor. Centinela siempre usa la clave activa para hacer todo en una sola llamada y, si falla por cuota, límite o error, rota al instante a la siguiente disponible.
        </p>

        <div className="relative">
          <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
            {ENV_BLOCK}
          </pre>
          <button
            type="button"
            onClick={() => handleCopy("env", ENV_BLOCK)}
            className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded cursor-pointer"
          >
            {copiedKey === "env" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {copiedKey === "env" ? "Copiado" : "Copiar"}
          </button>
        </div>

        <div className="flex items-center gap-2 pt-2">
          <Terminal className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-semibold text-slate-900">Ejecución local desde el repositorio</h3>
        </div>

        <div className="relative">
          <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
            {RUN_BLOCK}
          </pre>
          <button
            type="button"
            onClick={() => handleCopy("run", RUN_BLOCK)}
            className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded cursor-pointer"
          >
            {copiedKey === "run" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {copiedKey === "run" ? "Copiado" : "Copiar"}
          </button>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Límite técnico del navegador sobre el sistema operativo</h3>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Los navegadores web modernos permiten capturar cualquier pantalla o ventana mediante <code className="font-mono text-xs">getDisplayMedia</code> tras permiso explícito del usuario, pero bloquean por seguridad que una página web mueva directamente el ratón o pulse teclas fuera de la pestaña. En Centinela, la clave activa ejecuta acciones reales de forma autónoma sobre el <strong>Entorno vivo</strong> de la aplicación y, al compartir una pantalla externa, analiza cada fotograma y genera los comandos exactos con coordenadas normalizadas para auditarlos o conectarlos a un puente local de escritorio.
            </p>
          </div>
          <ExternalLink className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
        </div>
      </section>
    </div>
  );
}
