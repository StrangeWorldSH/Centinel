import React from "react";
import { Check, MousePointer2, Plus, Search, ShieldAlert } from "lucide-react";
import type { CursorOverlayState, WorkspaceState, WorkspaceTask } from "../types";

interface InteractiveWorkspaceProps {
  workspaceRef: React.RefObject<HTMLDivElement | null>;
  state: WorkspaceState;
  cursor: CursorOverlayState;
  onChangeFilter: (filter: WorkspaceState["filter"]) => void;
  onTogglePriorityOnly: () => void;
  onToggleBudgetApproved: () => void;
  onToggleAutoArchive: () => void;
  onSearchChange: (value: string) => void;
  onDraftTitleChange: (value: string) => void;
  onDraftPriorityChange: (value: WorkspaceTask["priority"]) => void;
  onAddTask: () => void;
  onCycleTaskStatus: (taskId: string) => void;
}

const FILTER_OPTIONS: Array<{ id: WorkspaceState["filter"]; label: string }> = [
  { id: "todas", label: "Todas" },
  { id: "pendiente", label: "Pendientes" },
  { id: "revisado", label: "Revisadas" },
  { id: "completado", label: "Completadas" },
];

function getStatusText(status: WorkspaceTask["status"]): string {
  if (status === "completado") return "Completado";
  if (status === "revisado") return "Revisado";
  return "Pendiente";
}

function getStatusClass(status: WorkspaceTask["status"]): string {
  if (status === "completado") return "text-emerald-700 font-medium";
  if (status === "revisado") return "text-blue-700 font-medium";
  return "text-amber-700 font-medium";
}

function getPriorityText(priority: WorkspaceTask["priority"]): string {
  if (priority === "alta") return "Alta";
  if (priority === "media") return "Media";
  return "Baja";
}

export function InteractiveWorkspace({
  workspaceRef,
  state,
  cursor,
  onChangeFilter,
  onTogglePriorityOnly,
  onToggleBudgetApproved,
  onToggleAutoArchive,
  onSearchChange,
  onDraftTitleChange,
  onDraftPriorityChange,
  onAddTask,
  onCycleTaskStatus,
}: InteractiveWorkspaceProps) {
  const visibleTasks = state.tasks.filter((task) => {
    if (state.filter !== "todas" && task.status !== state.filter) return false;
    if (state.priorityOnly && task.priority !== "alta") return false;
    if (
      state.searchQuery.trim() &&
      !task.title.toLowerCase().includes(state.searchQuery.trim().toLowerCase()) &&
      !task.owner.toLowerCase().includes(state.searchQuery.trim().toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  return (
    <div
      ref={workspaceRef}
      className="relative w-full h-full min-h-[420px] bg-white border border-slate-200 rounded-lg overflow-hidden select-none flex flex-col"
    >
      {/* Internal workspace header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Tablero operativo de tareas</h3>
          <p className="text-xs text-slate-500">
            Superficie real controlada con rotación automática de claves · {state.tasks.length} registros
          </p>
        </div>
        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-agent-id={`filter-${opt.id}`}
              data-agent-label={`Filtrar: ${opt.label}`}
              data-agent-type="tab"
              data-agent-active={state.filter === opt.id ? "true" : "false"}
              onClick={() => onChangeFilter(opt.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                state.filter === opt.id
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Controls row */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 px-4 py-3 border-b border-slate-100 items-center">
        <div className="md:col-span-5 relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={state.searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar tarea o responsable..."
            data-agent-id="input-search"
            data-agent-label="Buscar tarea"
            data-agent-type="input"
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>
        <div className="md:col-span-7 flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={state.priorityOnly}
              onChange={onTogglePriorityOnly}
              data-agent-id="toggle-priority-only"
              data-agent-label="Solo prioridad alta"
              data-agent-type="checkbox"
              className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>Solo prioridad alta</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={state.budgetApproved}
              onChange={onToggleBudgetApproved}
              data-agent-id="toggle-budget-approved"
              data-agent-label="Aprobar presupuesto"
              data-agent-type="checkbox"
              className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
            />
            <span>Aprobar presupuesto</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={state.autoArchive}
              onChange={onToggleAutoArchive}
              data-agent-id="toggle-auto-archive"
              data-agent-label="Archivar completadas"
              data-agent-type="checkbox"
              className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>Archivar completadas</span>
          </label>
        </div>
      </div>

      {/* Task table */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500 bg-slate-50/40">
              <th className="py-2 px-4">Tarea</th>
              <th className="py-2 px-3">Responsable</th>
              <th className="py-2 px-3">Prioridad</th>
              <th className="py-2 px-3">Estado</th>
              <th className="py-2 px-3 text-right">Fecha</th>
              <th className="py-2 px-4 text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {visibleTasks.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                  No hay tareas visibles con el filtro actual.
                </td>
              </tr>
            ) : (
              visibleTasks.map((task) => (
                <tr key={task.id} className="hover:bg-slate-50 transition-colors">
                  <td className="py-2.5 px-4 font-medium text-slate-900">{task.title}</td>
                  <td className="py-2.5 px-3 text-slate-600">{task.owner}</td>
                  <td className="py-2.5 px-3 text-slate-700">{getPriorityText(task.priority)}</td>
                  <td className={`py-2.5 px-3 ${getStatusClass(task.status)}`}>{getStatusText(task.status)}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{task.due}</td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      data-agent-id={`task-advance-${task.id}`}
                      data-agent-label={`Cambiar estado: ${task.title}`}
                      data-agent-type="button"
                      data-agent-active={task.status === "completado" ? "true" : "false"}
                      onClick={() => onCycleTaskStatus(task.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-slate-200 rounded hover:border-slate-300 hover:bg-white text-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      {task.status === "completado" ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-700" />
                          Reabrir
                        </>
                      ) : task.status === "revisado" ? (
                        "Completar"
                      ) : (
                        "Revisar"
                      )}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add new task form inside workspace */}
      <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={state.draftTitle}
          onChange={(e) => onDraftTitleChange(e.target.value)}
          placeholder="Nueva tarea para crear..."
          data-agent-id="input-new-task-title"
          data-agent-label="Título de nueva tarea"
          data-agent-type="input"
          className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
        />
        <select
          value={state.draftPriority}
          onChange={(e) => onDraftPriorityChange(e.target.value as WorkspaceTask["priority"])}
          data-agent-id="select-new-task-priority"
          data-agent-label="Prioridad de nueva tarea"
          data-agent-type="select"
          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
        >
          <option value="alta">Alta</option>
          <option value="media">Media</option>
          <option value="baja">Baja</option>
        </select>
        <button
          type="button"
          data-agent-id="btn-add-task"
          data-agent-label="Agregar tarea"
          data-agent-type="button"
          onClick={onAddTask}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Agregar tarea
        </button>
      </div>

      {/* Live status feedback line */}
      <div className="px-4 py-1.5 border-t border-slate-100 bg-white flex items-center justify-between text-[11px] text-slate-500">
        <span className="truncate">{state.lastActionNotice}</span>
        <span className="font-mono tabular-nums whitespace-nowrap ml-3">
          Presupuesto: {state.budgetApproved ? "Aprobado" : "Pendiente"}
        </span>
      </div>

      {/* Autonomous Cursor Overlay */}
      {cursor.visible && (
        <div
          className="pointer-events-none absolute z-20 transition-transform duration-300 ease-out"
          style={{
            left: 0,
            top: 0,
            transform: `translate3d(calc(${cursor.x / 10}% - 4px), calc(${cursor.y / 10}% - 4px), 0)`,
          }}
        >
          {cursor.clicking && (
            <span className="absolute left-1 top-1 w-8 h-8 rounded-full border-2 border-blue-600 animate-click-ring" />
          )}
          <div className="relative flex items-start gap-1.5">
            {cursor.mode === "blocked" || cursor.mode === "halted" ? (
              <ShieldAlert className="w-5 h-5 text-red-700 fill-red-100 drop-shadow-sm" />
            ) : (
              <MousePointer2 className="w-5 h-5 text-blue-700 fill-white drop-shadow-sm" />
            )}
            {cursor.label && (
              <span
                className={`px-2 py-0.5 text-[11px] font-medium rounded shadow-sm whitespace-nowrap ${
                  cursor.mode === "blocked" || cursor.mode === "halted"
                    ? "bg-red-700 text-white"
                    : "bg-slate-900 text-white"
                }`}
              >
                {cursor.label}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
