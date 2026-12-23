import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Download, Search, Trash2 } from "lucide-react";
import type { LogEntry, LogLevel } from "../types";
import { downloadLogsAsCsv, downloadLogsAsJson } from "../utils/capture";

interface AuditLogTableProps {
  logs: LogEntry[];
  instruction: string;
  onClearLogs: () => void;
  compact?: boolean;
}

const LEVEL_OPTIONS: Array<{ id: "todos" | LogLevel; label: string }> = [
  { id: "todos", label: "Todos" },
  { id: "action", label: "Acciones" },
  { id: "rotation", label: "Rotaciones" },
  { id: "security", label: "Seguridad" },
  { id: "escape", label: "Escape" },
  { id: "error", label: "Errores" },
];

function getLevelText(level: LogLevel): string {
  switch (level) {
    case "action":
      return "Acción";
    case "rotation":
      return "Rotación";
    case "security":
      return "Seguridad";
    case "escape":
      return "Escape";
    case "error":
      return "Error";
    case "system":
      return "Sistema";
    default:
      return "Info";
  }
}

function getLevelClass(level: LogLevel): string {
  switch (level) {
    case "action":
      return "text-blue-700 font-medium";
    case "rotation":
      return "text-amber-700 font-semibold";
    case "security":
      return "text-amber-700 font-medium";
    case "escape":
    case "error":
      return "text-red-700 font-semibold";
    default:
      return "text-slate-600";
  }
}

export function AuditLogTable({ logs, instruction, onClearLogs, compact = false }: AuditLogTableProps) {
  const [query, setQuery] = useState("");
  const [levelFilter, setLevelFilter] = useState<"todos" | LogLevel>("todos");
  const [keyFilter, setKeyFilter] = useState<string>("todos");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (levelFilter !== "todos" && entry.level !== levelFilter) return false;
      if (keyFilter !== "todos") {
        if (keyFilter === "sistema" && entry.keyId !== null) return false;
        if (keyFilter !== "sistema" && String(entry.keyId) !== keyFilter) return false;
      }
      if (q) {
        const hay = `${entry.actionSummary} ${entry.detail} ${entry.phase} ${entry.source}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, query, levelFilter, keyFilter]);

  const displayedLogs = compact ? filteredLogs.slice(0, 60) : filteredLogs;

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Registro detallado en tiempo real</h2>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {filteredLogs.length} de {logs.length} eventos
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar registro..."
              className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 w-44"
            />
          </div>

          <select
            value={keyFilter}
            onChange={(e) => setKeyFilter(e.target.value)}
            aria-label="Filtrar por clave"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            <option value="todos">Todas las claves</option>
            <option value="1">Clave 1</option>
            <option value="2">Clave 2</option>
            <option value="3">Clave 3</option>
            <option value="4">Clave 4</option>
            <option value="5">Clave 5</option>
            <option value="sistema">Sistema / Escape</option>
          </select>

          <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md overflow-x-auto">
            {LEVEL_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLevelFilter(opt.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  levelFilter === opt.id
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={logs.length === 0}
            onClick={() => downloadLogsAsJson(logs, instruction)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>

          <button
            type="button"
            disabled={logs.length === 0}
            onClick={() => downloadLogsAsCsv(logs)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>

          <button
            type="button"
            disabled={logs.length === 0}
            onClick={onClearLogs}
            title="Limpiar registro"
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs border border-slate-200 rounded-md text-slate-500 hover:text-red-700 hover:border-red-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className={`${compact ? "max-h-[300px]" : "max-h-[600px]"} overflow-auto`}>
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 bg-slate-50 z-10 border-b border-slate-200">
            <tr className="text-[11px] font-medium text-slate-500">
              <th className="py-2 pl-4 pr-2 w-7" />
              <th className="py-2 px-2">Hora</th>
              <th className="py-2 px-2 text-right">Paso</th>
              <th className="py-2 px-2">Origen</th>
              <th className="py-2 px-2">Nivel</th>
              <th className="py-2 px-2">Fase / Acción</th>
              <th className="py-2 px-2 text-right">Coords</th>
              <th className="py-2 px-4 text-right">Latencia</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {displayedLogs.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 px-4 text-center text-slate-500">
                  El registro aparecerá aquí en cuanto concedas permisos, escribas una instrucción e inicies una ejecución.
                </td>
              </tr>
            ) : (
              displayedLogs.map((entry) => {
                const isExpanded = expandedId === entry.id;
                return (
                  <React.Fragment key={entry.id}>
                    <tr
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                      className={`cursor-pointer transition-colors ${
                        entry.level === "escape"
                          ? "bg-red-50/70 hover:bg-red-50"
                          : entry.level === "rotation"
                            ? "bg-amber-50/50 hover:bg-amber-50/70"
                            : entry.level === "error"
                              ? "bg-red-50/40 hover:bg-red-50/60"
                              : "hover:bg-slate-50"
                      }`}
                    >
                      <td className="py-2 pl-4 pr-1 text-slate-400">
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </td>
                      <td className="py-2 px-2 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {entry.timestamp}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">
                        {entry.step > 0 ? `#${entry.step}` : "—"}
                      </td>
                      <td className="py-2 px-2 text-slate-800 whitespace-nowrap font-medium">
                        {entry.source}
                      </td>
                      <td className={`py-2 px-2 whitespace-nowrap ${getLevelClass(entry.level)}`}>
                        {getLevelText(entry.level)}
                      </td>
                      <td className="py-2 px-2 text-slate-700 max-w-[380px] truncate">
                        <span className="text-slate-500">{entry.phase} · </span>
                        {entry.actionSummary}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {entry.coordinates ? `${entry.coordinates.x}, ${entry.coordinates.y}` : "—"}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {entry.latencyMs != null ? `${entry.latencyMs} ms` : "—"}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={8} className="px-6 py-3">
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                            <div className={entry.frameThumb ? "md:col-span-8" : "md:col-span-12"}>
                              <p className="text-xs font-medium text-slate-900 mb-1">Detalle completo</p>
                              <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                                {entry.detail}
                              </p>
                              {entry.rawPayload !== undefined && (
                                <pre className="mt-2 p-2.5 bg-white border border-slate-200 rounded text-[11px] font-mono text-slate-700 overflow-x-auto max-h-48">
                                  {JSON.stringify(entry.rawPayload, null, 2)}
                                </pre>
                              )}
                            </div>
                            {entry.frameThumb && (
                              <div className="md:col-span-4">
                                <p className="text-xs font-medium text-slate-900 mb-1">Captura asociada</p>
                                <img
                                  src={entry.frameThumb}
                                  alt="Fotograma capturado en este evento"
                                  referrerPolicy="no-referrer"
                                  className="w-full rounded border border-slate-200 bg-white"
                                />
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
