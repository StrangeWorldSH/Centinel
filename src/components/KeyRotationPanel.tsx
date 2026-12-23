import { AlertCircle, CheckCircle2, Clock, RefreshCw, RotateCcw, ShieldOff } from "lucide-react";
import type { KeyPoolSnapshot, KeySlotStatus } from "../types";

interface KeyRotationPanelProps {
  pool: KeyPoolSnapshot;
  currentStep: number;
  progressPercent: number;
  isRunning: boolean;
  attemptingKeyId: number | null;
  lastDecisionSummary: string;
  onManualRotate: () => void;
  onResetPool: () => void;
}

function getHealthLabel(slot: KeySlotStatus, attemptingKeyId: number | null): string {
  if (attemptingKeyId === slot.id) return "Ejecutando ahora";
  switch (slot.health) {
    case "active":
      return "Activa";
    case "ready":
      return "En reserva";
    case "cooldown":
      return "En pausa por error";
    case "invalid":
      return "Inválida";
    default:
      return "Sin configurar";
  }
}

function getHealthClass(slot: KeySlotStatus, attemptingKeyId: number | null): string {
  if (attemptingKeyId === slot.id) return "text-blue-700 font-semibold";
  switch (slot.health) {
    case "active":
      return "text-emerald-700 font-semibold";
    case "ready":
      return "text-slate-600";
    case "cooldown":
      return "text-amber-700 font-medium";
    case "invalid":
      return "text-red-700 font-medium";
    default:
      return "text-slate-400";
  }
}

function renderHealthIcon(slot: KeySlotStatus, attemptingKeyId: number | null) {
  if (attemptingKeyId === slot.id) return <RefreshCw className="w-3.5 h-3.5 text-blue-700 shrink-0" />;
  switch (slot.health) {
    case "active":
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />;
    case "ready":
      return <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
    case "cooldown":
      return <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0" />;
    case "invalid":
      return <ShieldOff className="w-3.5 h-3.5 text-red-700 shrink-0" />;
    default:
      return <Clock className="w-3.5 h-3.5 text-slate-300 shrink-0" />;
  }
}

function getKeyModeText(keyMode: KeySlotStatus["keyMode"]): string {
  if (keyMode === "dedicated") return "Dedicada";
  if (keyMode === "shared_fallback") return "Respaldo compartido";
  return "No definida";
}

export function KeyRotationPanel({
  pool,
  currentStep,
  progressPercent,
  isRunning,
  attemptingKeyId,
  lastDecisionSummary,
  onManualRotate,
  onResetPool,
}: KeyRotationPanelProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-lg flex flex-col h-full">
      <div className="px-4 py-3 border-b border-slate-200 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">Rotación de 5 claves Gemini</h2>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
            {pool.model} · Paso {currentStep} · {progressPercent}% · Rotaciones: {pool.totalRotations}
          </p>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1 bg-slate-100 w-full overflow-hidden">
        <div
          className="h-full bg-blue-700 transition-transform duration-300 origin-left"
          style={{ transform: `scaleX(${Math.max(0, Math.min(100, progressPercent)) / 100})` }}
        />
      </div>

      {/* Active motor explanation */}
      <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-100 text-xs text-slate-600 leading-relaxed">
        Una sola clave hace todo en cada captura (visión, seguridad, acción y registro). Si falla, salta automáticamente a la siguiente en el ciclo <span className="font-mono text-slate-800">1→2→3→4→5</span>.
      </div>

      {/* Slot list */}
      <div className="divide-y divide-slate-100 flex-1 overflow-auto">
        {pool.slots.map((slot) => {
          const isCurrent = slot.id === pool.activeKeyId && slot.keyMode !== "missing";
          return (
            <div
              key={slot.id}
              className={`px-4 py-3 flex flex-col gap-1 transition-colors ${
                attemptingKeyId === slot.id
                  ? "bg-blue-50/50"
                  : isCurrent
                    ? "bg-emerald-50/30"
                    : "bg-white"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {renderHealthIcon(slot, attemptingKeyId)}
                    <h3 className="text-xs font-semibold text-slate-900">
                      {slot.label}
                      {isCurrent && attemptingKeyId !== slot.id ? " · Principal" : ""}
                    </h3>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 font-mono">
                    {slot.envVar} · {getKeyModeText(slot.keyMode)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className={`text-[11px] whitespace-nowrap ${getHealthClass(slot, attemptingKeyId)}`}>
                    {getHealthLabel(slot, attemptingKeyId)}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-400">
                    {slot.lastLatencyMs != null ? `${slot.lastLatencyMs} ms` : "—"}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                <span>
                  OK: {slot.successCount} · Fallos: {slot.failureCount}
                </span>
                {slot.health === "cooldown" && slot.cooldownUntil && (
                  <span className="text-amber-700">
                    Espera {Math.max(0, Math.ceil((slot.cooldownUntil - Date.now()) / 1000))}s
                  </span>
                )}
              </div>

              {slot.lastError && (
                <p className="text-[11px] text-red-700 leading-snug">{slot.lastError}</p>
              )}
            </div>
          );
        })}
      </div>

      {/* Latest unified decision */}
      {lastDecisionSummary && (
        <div className="px-4 py-2.5 border-t border-slate-100 bg-white">
          <p className="text-[11px] font-medium text-slate-500">Última decisión</p>
          <p className="text-xs text-slate-700 mt-0.5 line-clamp-2">{lastDecisionSummary}</p>
        </div>
      )}

      {/* Manual rotation controls */}
      <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={isRunning || pool.configuredCount < 2}
          onClick={onManualRotate}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className="w-3 h-3" />
          Rotar clave
        </button>
        <button
          type="button"
          disabled={isRunning}
          onClick={onResetPool}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-3 h-3" />
          Volver a Clave 1
        </button>
      </div>
    </section>
  );
}
