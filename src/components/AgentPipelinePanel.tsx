import { AlertCircle, CheckCircle2, Clock, ShieldOff, Square } from "lucide-react";
import type { AgentRuntimeState } from "../types";

interface AgentPipelinePanelProps {
  agents: AgentRuntimeState[];
  currentStep: number;
  progressPercent: number;
  activeModel: string;
}

function getAgentStateLabel(state: AgentRuntimeState["state"]): string {
  switch (state) {
    case "working":
      return "Analizando";
    case "done":
      return "Completado";
    case "blocked":
      return "Bloqueado";
    case "stopped":
      return "Detenido";
    case "error":
      return "Error";
    default:
      return "En espera";
  }
}

function getAgentStateClass(state: AgentRuntimeState["state"]): string {
  switch (state) {
    case "working":
      return "text-blue-700 font-medium";
    case "done":
      return "text-emerald-700 font-medium";
    case "blocked":
    case "error":
    case "stopped":
      return "text-red-700 font-medium";
    default:
      return "text-slate-500";
  }
}

function getKeyModeLabel(keyMode: AgentRuntimeState["keyMode"]): string {
  if (keyMode === "dedicated") return "Clave dedicada";
  if (keyMode === "shared_fallback") return "Respaldo compartido";
  return "Sin configurar";
}

function renderStateIcon(state: AgentRuntimeState["state"]) {
  switch (state) {
    case "working":
      return <Clock className="w-3.5 h-3.5 text-blue-700 shrink-0" />;
    case "done":
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />;
    case "blocked":
      return <ShieldOff className="w-3.5 h-3.5 text-red-700 shrink-0" />;
    case "stopped":
      return <Square className="w-3.5 h-3.5 text-red-700 shrink-0" />;
    case "error":
      return <AlertCircle className="w-3.5 h-3.5 text-red-700 shrink-0" />;
    default:
      return <Clock className="w-3.5 h-3.5 text-slate-300 shrink-0" />;
  }
}

export function AgentPipelinePanel({
  agents,
  currentStep,
  progressPercent,
  activeModel,
}: AgentPipelinePanelProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-lg flex flex-col h-full">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Cinco agentes Gemini</h2>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {activeModel} · Ciclo {currentStep} · {progressPercent}%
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

      <div className="divide-y divide-slate-100 flex-1 overflow-auto">
        {agents.map((agent) => (
          <div key={agent.id} className="px-4 py-3 flex flex-col gap-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {renderStateIcon(agent.state)}
                  <h3 className="text-xs font-semibold text-slate-900 truncate">{agent.name}</h3>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {agent.envVar} · {getKeyModeLabel(agent.keyMode)}
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className={`text-[11px] whitespace-nowrap ${getAgentStateClass(agent.state)}`}>
                  {getAgentStateLabel(agent.state)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-400">
                  {agent.lastLatencyMs != null ? `${agent.lastLatencyMs} ms` : "—"}
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
              {agent.lastSummary || agent.description}
            </p>
          </div>
        ))}
      </div>

      <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/60 text-[11px] text-slate-500">
        Las claves se gestionan exclusivamente en el servidor mediante variables de entorno.
      </div>
    </section>
  );
}
