import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  GitBranch,
  LayoutGrid,
  ListChecks,
  Monitor,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
  Upload,
} from "lucide-react";
import type {
  AgentRuntimeState,
  AgentSlotStatus,
  AuditResult,
  CursorOverlayState,
  DomElementSummary,
  ExecutionCommand,
  HistoryEntry,
  LogEntry,
  LogLevel,
  PermissionState,
  RunStatus,
  SourceMode,
  WorkspaceState,
  WorkspaceTask,
} from "./types";
import {
  captureImageElementFrame,
  captureVideoFrame,
  collectWorkspaceElements,
  createThumbnailFromDataUrl,
  formatExactTimestamp,
  renderWorkspaceSnapshot,
} from "./utils/capture";
import { InteractiveWorkspace } from "./components/InteractiveWorkspace";
import { AgentPipelinePanel } from "./components/AgentPipelinePanel";
import { AuditLogTable } from "./components/AuditLogTable";
import { GitHubDeployView } from "./components/GitHubDeployView";

type NavView = "operacion" | "entorno" | "registro" | "github";

const MAX_AUTONOMOUS_STEPS = 12;

const DEFAULT_AGENT_SLOTS: AgentSlotStatus[] = [
  {
    id: 1,
    envVar: "GEMINI_API_KEY_1",
    name: "Agente 1 · Visión",
    role: "Captura y lectura visual",
    description: "Examina el fotograma actual, identifica controles visibles, textos y estado de la pantalla.",
    model: "gemini-helium",
    keyMode: "missing",
    ready: false,
  },
  {
    id: 2,
    envVar: "GEMINI_API_KEY_2",
    name: "Agente 2 · Planificación",
    role: "Selección de acción",
    description: "Compara la instrucción del usuario con la escena visual y propone la siguiente acción atómica.",
    model: "gemini-helium",
    keyMode: "missing",
    ready: false,
  },
  {
    id: 3,
    envVar: "GEMINI_API_KEY_3",
    name: "Agente 3 · Seguridad",
    role: "Validación y permisos",
    description: "Verifica que la acción propuesta respete el objetivo, el alcance y la autorización activa.",
    model: "gemini-helium",
    keyMode: "missing",
    ready: false,
  },
  {
    id: 4,
    envVar: "GEMINI_API_KEY_4",
    name: "Agente 4 · Ejecución",
    role: "Coordenadas y comando",
    description: "Ajusta las coordenadas finales (0–1000) o el elemento destino para ejecutar la acción.",
    model: "gemini-helium",
    keyMode: "missing",
    ready: false,
  },
  {
    id: 5,
    envVar: "GEMINI_API_KEY_5",
    name: "Agente 5 · Auditoría",
    role: "Registro en tiempo real",
    description: "Documenta el resultado, estima el avance de la tarea y resume el siguiente paso.",
    model: "gemini-helium",
    keyMode: "missing",
    ready: false,
  },
];

const INITIAL_WORKSPACE_STATE: WorkspaceState = {
  filter: "todas",
  priorityOnly: false,
  budgetApproved: false,
  autoArchive: false,
  searchQuery: "",
  draftTitle: "",
  draftPriority: "alta",
  lastActionNotice: "Listo para recibir instrucciones del usuario.",
  tasks: [
    {
      id: "t1",
      title: "Revisar informe trimestral",
      owner: "Ana Ruiz",
      priority: "alta",
      status: "pendiente",
      due: "2026-12-24",
    },
    {
      id: "t2",
      title: "Validar envío #402",
      owner: "Carlos Mora",
      priority: "alta",
      status: "pendiente",
      due: "2026-12-24",
    },
    {
      id: "t3",
      title: "Actualizar permisos del repo",
      owner: "Lucía Vega",
      priority: "media",
      status: "revisado",
      due: "2026-12-26",
    },
    {
      id: "t4",
      title: "Cerrar acta de soporte",
      owner: "Diego Soto",
      priority: "baja",
      status: "completado",
      due: "2026-12-22",
    },
  ],
};

const QUICK_INSTRUCTIONS = [
  "Filtra solo tareas de prioridad alta y aprueba el presupuesto",
  "Crea una nueva tarea llamada 'Enviar despliegue' con prioridad alta",
  "Cambia 'Validar envío #402' a estado revisado y activa archivar completadas",
];

function createInitialAgents(slots: AgentSlotStatus[]): AgentRuntimeState[] {
  return slots.map((slot) => ({
    ...slot,
    state: "idle",
    lastSummary: "",
    lastLatencyMs: null,
    lastData: null,
    cyclesCompleted: 0,
  }));
}

function getRunStatusLabel(status: RunStatus): string {
  switch (status) {
    case "running":
      return "En ejecución autónoma";
    case "halted_escape":
      return "Detenido por Escape";
    case "completed":
      return "Instrucción completada";
    case "paused":
      return "Pausado";
    case "error":
      return "Error de ejecución";
    default:
      return "En espera de instrucción";
  }
}

function getRunStatusClass(status: RunStatus): string {
  switch (status) {
    case "running":
      return "text-blue-700 font-semibold";
    case "halted_escape":
    case "error":
      return "text-red-700 font-semibold";
    case "completed":
      return "text-emerald-700 font-semibold";
    case "paused":
      return "text-amber-700 font-semibold";
    default:
      return "text-slate-600 font-medium";
  }
}

function getInitialNotificationPermission(): PermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  return "prompt";
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export default function App() {
  const [activeView, setActiveView] = useState<NavView>("operacion");
  const [sourceMode, setSourceMode] = useState<SourceMode>("workspace");
  const [instruction, setInstruction] = useState("");
  const [autonomousConsent, setAutonomousConsent] = useState(false);
  const [captureIntervalMs, setCaptureIntervalMs] = useState(1400);

  const [screenPermission, setScreenPermission] = useState<PermissionState>(() =>
    typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia) ? "prompt" : "unsupported"
  );
  const [notificationPermission, setNotificationPermission] = useState<PermissionState>(getInitialNotificationPermission);

  const [agents, setAgents] = useState<AgentRuntimeState[]>(() => createInitialAgents(DEFAULT_AGENT_SLOTS));
  const [activeModel, setActiveModel] = useState("gemini-helium");
  const [backendAvailable, setBackendAvailable] = useState<boolean | null>(null);
  const [backendMessage, setBackendMessage] = useState<string>("");

  const [runStatus, setRunStatus] = useState<RunStatus>("idle");
  const [currentStep, setCurrentStep] = useState(0);
  const [progressPercent, setProgressPercent] = useState(0);
  const [escapeBanner, setEscapeBanner] = useState<string | null>(null);
  const [uploadedFrameUrl, setUploadedFrameUrl] = useState<string | null>(null);
  const [latestThumbUrl, setLatestThumbUrl] = useState<string | null>(null);
  const [lastScreenError, setLastScreenError] = useState<string | null>(null);

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>(INITIAL_WORKSPACE_STATE);
  const [cursor, setCursor] = useState<CursorOverlayState>({
    visible: false,
    x: 500,
    y: 500,
    label: "",
    clicking: false,
    mode: "idle",
  });

  // Refs for low-latency abort & live loop consistency
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const uploadImgRef = useRef<HTMLImageElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const workspaceStateRef = useRef<WorkspaceState>(workspaceState);
  workspaceStateRef.current = workspaceState;

  const isRunningRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeAgentIdRef = useRef<number | null>(null);
  const cycleStartEpochRef = useRef<number>(0);
  const currentStepRef = useRef<number>(0);
  const historyRef = useRef<HistoryEntry[]>([]);
  const lastFrameThumbRef = useRef<string>("");

  const appendLog = useCallback(
    (entry: Omit<LogEntry, "id" | "timestamp" | "epochMs">) => {
      const now = new Date();
      const full: LogEntry = {
        ...entry,
        id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: formatExactTimestamp(now),
        epochMs: now.getTime(),
      };
      setLogs((prev) => [full, ...prev].slice(0, 400));
    },
    []
  );

  // Sync live video stream when changing views/sourceMode
  useEffect(() => {
    if (videoRef.current && mediaStreamRef.current) {
      if (videoRef.current.srcObject !== mediaStreamRef.current) {
        videoRef.current.srcObject = mediaStreamRef.current;
      }
      videoRef.current.play().catch(() => undefined);
    }
  }, [activeView, sourceMode, screenPermission]);

  // Fetch non-secret agent slot readiness from Express backend
  const fetchAgentStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/agents/status", { method: "GET" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        model: string;
        readyCount: number;
        dedicatedCount: number;
        agents: AgentSlotStatus[];
      };
      setBackendAvailable(true);
      setActiveModel(data.model || "gemini-helium");
      setAgents((prev) =>
        data.agents.map((slot) => {
          const existing = prev.find((p) => p.id === slot.id);
          return {
            ...slot,
            state: existing?.state ?? "idle",
            lastSummary: existing?.lastSummary ?? "",
            lastLatencyMs: existing?.lastLatencyMs ?? null,
            lastData: existing?.lastData ?? null,
            cyclesCompleted: existing?.cyclesCompleted ?? 0,
          };
        })
      );
      if (data.readyCount === 0) {
        setBackendMessage("El servidor está activo, pero faltan claves GEMINI_API_KEY en Settings > Secrets.");
      } else if (data.dedicatedCount < 5) {
        setBackendMessage(
          `${data.dedicatedCount}/5 claves dedicadas definidas; los agentes restantes usan respaldo compartido.`
        );
      } else {
        setBackendMessage("Las 5 claves independientes de Gemini están listas en el servidor.");
      }
    } catch {
      setBackendAvailable(false);
      setBackendMessage(
        "Modo estático detectado (como GitHub Pages). Inicia el servidor Express incluido para activar los 5 agentes Gemini en vivo."
      );
    }
  }, []);

  useEffect(() => {
    fetchAgentStatus();
  }, [fetchAgentStatus]);

  const stopScreenStream = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      stopScreenStream();
    };
  }, [stopScreenStream]);

  const requestScreenPermission = useCallback(async () => {
    setLastScreenError(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setScreenPermission("unsupported");
      setLastScreenError(
        "Este navegador o contenedor no permite captura de pantalla directa. Usa el Entorno vivo o sube una captura."
      );
      appendLog({
        step: currentStepRef.current,
        agentId: null,
        source: "Sistema",
        level: "error",
        phase: "Permisos",
        actionSummary: "Captura de pantalla no soportada",
        detail: "navigator.mediaDevices.getDisplayMedia no está disponible en este contexto.",
      });
      return;
    }

    try {
      stopScreenStream();
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      mediaStreamRef.current = stream;
      setScreenPermission("granted");
      setSourceMode("screen");

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.onended = () => {
          mediaStreamRef.current = null;
          setScreenPermission("prompt");
          if (isRunningRef.current) {
            isRunningRef.current = false;
            abortControllerRef.current?.abort();
            setRunStatus("paused");
          }
          appendLog({
            step: currentStepRef.current,
            agentId: null,
            source: "Sistema",
            level: "system",
            phase: "Permisos",
            actionSummary: "Compartición de pantalla finalizada",
            detail: "El usuario dejó de compartir la pantalla desde el navegador.",
          });
        };
      }

      appendLog({
        step: currentStepRef.current,
        agentId: null,
        source: "Sistema",
        level: "system",
        phase: "Permisos",
        actionSummary: "Permiso de pantalla concedido",
        detail: "Captura en vivo autorizada mediante getDisplayMedia.",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Permiso denegado";
      setScreenPermission("denied");
      setLastScreenError(
        "Permiso de pantalla cancelado o bloqueado por el navegador. Puedes reintentar o usar el Entorno vivo."
      );
      appendLog({
        step: currentStepRef.current,
        agentId: null,
        source: "Sistema",
        level: "security",
        phase: "Permisos",
        actionSummary: "Permiso de pantalla rechazado",
        detail: msg,
      });
    }
  }, [appendLog, stopScreenStream]);

  const requestNotifications = useCallback(async () => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotificationPermission("unsupported");
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setNotificationPermission(result === "granted" ? "granted" : result === "denied" ? "denied" : "prompt");
      appendLog({
        step: currentStepRef.current,
        agentId: null,
        source: "Sistema",
        level: "system",
        phase: "Permisos",
        actionSummary: `Notificaciones: ${result === "granted" ? "concedidas" : "rechazadas"}`,
        detail: "Se usarán para avisar cuando Escape detenga una ejecución o un agente bloquee una acción.",
      });
    } catch {
      setNotificationPermission("denied");
    }
  }, [appendLog]);

  const notifyUser = useCallback((title: string, body: string) => {
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(title, { body });
      } catch {
        // Silent in restricted contexts
      }
    }
  }, []);

  // Workspace mutation helpers (used both by user & autonomously by Agent 4)
  const applyWorkspaceTaskAdd = useCallback((titleInput?: string, priorityInput?: WorkspaceTask["priority"]) => {
    setWorkspaceState((prev) => {
      const cleanTitle = (titleInput ?? prev.draftTitle).trim();
      if (!cleanTitle) {
        return { ...prev, lastActionNotice: "Escribe un título antes de crear una tarea." };
      }
      const nextPriority: WorkspaceTask["priority"] = priorityInput ?? prev.draftPriority;
      const newTask: WorkspaceTask = {
        id: `t-${Date.now().toString(36)}`,
        title: cleanTitle,
        owner: "Centinela",
        priority: nextPriority,
        status: "pendiente",
        due: "2026-12-25",
      };
      return {
        ...prev,
        draftTitle: "",
        tasks: [newTask, ...prev.tasks],
        lastActionNotice: `Tarea creada: "${cleanTitle}" (${nextPriority}).`,
      };
    });
  }, []);

  const cycleTaskStatus = useCallback((taskId: string) => {
    setWorkspaceState((prev) => {
      const updated = prev.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const nextStatus: WorkspaceTask["status"] =
          task.status === "pendiente" ? "revisado" : task.status === "revisado" ? "completado" : "pendiente";
        return { ...task, status: nextStatus };
      });
      const changed = updated.find((t) => t.id === taskId);
      return {
        ...prev,
        tasks: updated,
        lastActionNotice: changed ? `"${changed.title}" ahora está ${changed.status}.` : prev.lastActionNotice,
      };
    });
  }, []);

  // Emergency Escape Kill Switch
  const haltWithEscape = useCallback(
    (triggerLabel: "Tecla Escape" | "Botón Detener") => {
      const wasRunning = isRunningRef.current || Boolean(abortControllerRef.current);
      const interruptedAgent = activeAgentIdRef.current;
      const elapsedMs = cycleStartEpochRef.current > 0 ? Date.now() - cycleStartEpochRef.current : 0;

      isRunningRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      activeAgentIdRef.current = null;

      setRunStatus("halted_escape");
      setAgents((prev) =>
        prev.map((a) => (a.state === "working" ? { ...a, state: "stopped", lastSummary: "Interrumpido por Escape." } : a))
      );
      setCursor((prev) => ({
        ...prev,
        visible: prev.visible,
        clicking: false,
        mode: "halted",
        label: "Frenado (Esc)",
      }));

      const bannerMsg = wasRunning
        ? `Acción frenada al instante (${triggerLabel}) en el paso #${currentStepRef.current}${
            interruptedAgent ? ` durante el Agente ${interruptedAgent}` : ""
          } (${elapsedMs} ms transcurridos).`
        : `Freno de seguridad activado (${triggerLabel}). Ninguna acción autónoma está en curso.`;

      setEscapeBanner(bannerMsg);

      appendLog({
        step: currentStepRef.current,
        agentId: null,
        source: triggerLabel === "Tecla Escape" ? "Escape" : "Usuario",
        level: "escape",
        phase: "Freno de emergencia",
        actionSummary: bannerMsg,
        latencyMs: elapsedMs > 0 ? elapsedMs : null,
        detail: [
          `Disparador: ${triggerLabel}`,
          `Estado previo: ${wasRunning ? "Ejecución autónoma activa" : "En espera"}`,
          `Agente interrumpido: ${interruptedAgent ? `Agente ${interruptedAgent}` : "Ninguno en proceso"}`,
          `Pasos completados en esta sesión: ${currentStepRef.current}`,
          `Instrucción congelada: ${instruction.trim() || "(vacía)"}`,
        ].join("\n"),
        frameThumb: lastFrameThumbRef.current || undefined,
      });

      if (wasRunning) {
        notifyUser("Centinela detenido por Escape", bannerMsg);
      }
    },
    [appendLog, instruction, notifyUser]
  );

  // Global capture-phase Escape listener
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        haltWithEscape("Tecla Escape");
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [haltWithEscape]);

  // Execute approved command on the live interactive workspace
  const executeWorkspaceAction = useCallback(
    async (command: ExecutionCommand, signal: AbortSignal): Promise<string> => {
      setCursor({
        visible: true,
        x: command.x,
        y: command.y,
        label: command.targetLabel || command.commandType,
        clicking: false,
        mode: command.execute ? "moving" : "blocked",
      });

      const moved = await sleepWithAbort(320, signal);
      if (!moved) return "Interrumpido antes de ejecutar.";

      if (!command.execute || command.commandType === "blocked" || command.commandType === "observe") {
        return command.executionNote || "Sin cambios en el entorno.";
      }

      if (command.commandType === "done") {
        return "La instrucción fue verificada como completada.";
      }

      setCursor((prev) => ({ ...prev, clicking: true, mode: "click" }));

      const id = command.targetId ?? "";
      let resultNote = `Acción ejecutada en ${command.targetLabel}`;

      if (id.startsWith("filter-")) {
        const nextFilter = id.replace("filter-", "") as WorkspaceState["filter"];
        if (["todas", "pendiente", "revisado", "completado"].includes(nextFilter)) {
          setWorkspaceState((prev) => ({
            ...prev,
            filter: nextFilter,
            lastActionNotice: `Filtro cambiado a "${nextFilter}".`,
          }));
          resultNote = `Filtro actualizado a ${nextFilter}.`;
        }
      } else if (id === "toggle-priority-only") {
        setWorkspaceState((prev) => ({
          ...prev,
          priorityOnly: !prev.priorityOnly,
          lastActionNotice: `Solo prioridad alta: ${!prev.priorityOnly ? "activado" : "desactivado"}.`,
        }));
        resultNote = "Alternó el filtro Solo prioridad alta.";
      } else if (id === "toggle-budget-approved") {
        setWorkspaceState((prev) => ({
          ...prev,
          budgetApproved: !prev.budgetApproved,
          lastActionNotice: `Presupuesto: ${!prev.budgetApproved ? "aprobado" : "pendiente"}.`,
        }));
        resultNote = "Alternó el estado de Aprobar presupuesto.";
      } else if (id === "toggle-auto-archive") {
        setWorkspaceState((prev) => ({
          ...prev,
          autoArchive: !prev.autoArchive,
          lastActionNotice: `Archivar completadas: ${!prev.autoArchive ? "activado" : "desactivado"}.`,
        }));
        resultNote = "Alternó la opción Archivar completadas.";
      } else if (id === "input-search") {
        const val = command.value ?? "";
        setWorkspaceState((prev) => ({
          ...prev,
          searchQuery: val,
          lastActionNotice: `Búsqueda actualizada: "${val}".`,
        }));
        resultNote = `Escribió "${val}" en buscar.`;
      } else if (id === "input-new-task-title") {
        const val = command.value ?? "";
        setWorkspaceState((prev) => ({
          ...prev,
          draftTitle: val,
          lastActionNotice: `Título preparado: "${val}".`,
        }));
        resultNote = `Escribió "${val}" en título de nueva tarea.`;
      } else if (id === "select-new-task-priority") {
        const val = (command.value ?? "alta").toLowerCase();
        const prio: WorkspaceTask["priority"] =
          val.includes("baja") ? "baja" : val.includes("media") ? "media" : "alta";
        setWorkspaceState((prev) => ({
          ...prev,
          draftPriority: prio,
          lastActionNotice: `Prioridad seleccionada: ${prio}.`,
        }));
        resultNote = `Seleccionó prioridad ${prio}.`;
      } else if (id === "btn-add-task") {
        applyWorkspaceTaskAdd(command.value || undefined);
        resultNote = "Pulsó Agregar tarea.";
      } else if (id.startsWith("task-advance-")) {
        const taskId = id.replace("task-advance-", "");
        cycleTaskStatus(taskId);
        resultNote = `Cambió el estado de la tarea ${taskId}.`;
      } else if (id && workspaceRef.current) {
        const el = workspaceRef.current.querySelector<HTMLElement>(`[data-agent-id="${CSS.escape(id)}"]`);
        if (el) {
          el.click();
          resultNote = `Clic ejecutado en elemento ${id}.`;
        }
      }

      await sleepWithAbort(360, signal);
      setCursor((prev) => ({ ...prev, clicking: false, mode: "idle" }));
      return resultNote;
    },
    [applyWorkspaceTaskAdd, cycleTaskStatus]
  );

  // Capture current frame depending on active sourceMode
  const captureCurrentFrame = useCallback((): {
    base64: string;
    dataUrl: string;
    mimeType: "image/jpeg";
    domElements: DomElementSummary[];
  } | null => {
    if (sourceMode === "screen") {
      if (!videoRef.current) return null;
      const frame = captureVideoFrame(videoRef.current, 1024);
      if (!frame) return null;
      return { ...frame, domElements: [] };
    }
    if (sourceMode === "upload") {
      if (!uploadImgRef.current) return null;
      const frame = captureImageElementFrame(uploadImgRef.current, 1024);
      if (!frame) return null;
      return { ...frame, domElements: [] };
    }
    if (!workspaceRef.current) return null;
    const domElements = collectWorkspaceElements(workspaceRef.current);
    const frame = renderWorkspaceSnapshot(workspaceRef.current, workspaceStateRef.current, domElements);
    if (!frame) return null;
    return { ...frame, domElements };
  }, [sourceMode]);

  const startAutonomousRun = useCallback(async () => {
    const trimmedInstruction = instruction.trim();
    if (!trimmedInstruction) {
      appendLog({
        step: 0,
        agentId: null,
        source: "Sistema",
        level: "security",
        phase: "Validación",
        actionSummary: "Instrucción obligatoria faltante",
        detail: "El usuario debe escribir primero una instrucción antes de iniciar a los cinco agentes.",
      });
      return;
    }

    if (!autonomousConsent) {
      appendLog({
        step: 0,
        agentId: null,
        source: "Sistema",
        level: "security",
        phase: "Permisos",
        actionSummary: "Autorización de control pendiente",
        detail: "Marca la casilla de autorización explícita antes de permitir el ciclo autónomo.",
      });
      return;
    }

    if (sourceMode === "screen" && screenPermission !== "granted") {
      await requestScreenPermission();
      return;
    }

    if (sourceMode === "upload" && !uploadedFrameUrl) {
      fileInputRef.current?.click();
      return;
    }

    setEscapeBanner(null);
    setRunStatus("running");
    setProgressPercent(0);
    setCurrentStep(0);
    currentStepRef.current = 0;
    historyRef.current = [];
    isRunningRef.current = true;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    appendLog({
      step: 0,
      agentId: null,
      source: "Sistema",
      level: "system",
      phase: "Inicio",
      actionSummary: "Ciclo autónomo iniciado",
      detail: `Instrucción: "${trimmedInstruction}" · Origen: ${sourceMode} · Pulsa Escape en cualquier momento para frenar.`,
    });

    let step = 0;

    while (isRunningRef.current && !controller.signal.aborted && step < MAX_AUTONOMOUS_STEPS) {
      step += 1;
      currentStepRef.current = step;
      setCurrentStep(step);
      cycleStartEpochRef.current = Date.now();

      const captured = captureCurrentFrame();
      if (!captured) {
        setRunStatus("error");
        isRunningRef.current = false;
        appendLog({
          step,
          agentId: null,
          source: "Sistema",
          level: "error",
          phase: "Captura",
          actionSummary: "No se pudo obtener el fotograma actual",
          detail:
            sourceMode === "screen"
              ? "Asegúrate de que la compartición de pantalla esté activa y emitiendo vídeo."
              : "El entorno de captura no está visible en pantalla.",
        });
        break;
      }

      const thumb = await createThumbnailFromDataUrl(captured.dataUrl, 180);
      lastFrameThumbRef.current = thumb;
      setLatestThumbUrl(thumb);

      if (controller.signal.aborted || !isRunningRef.current) break;

      setAgents((prev) => prev.map((a) => ({ ...a, state: "idle" })));

      let cycleExecution: ExecutionCommand | null = null;
      let cycleAudit: AuditResult | null = null;
      let cycleFailed = false;

      try {
        const response = await fetch("/api/orchestrate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            instruction: trimmedInstruction,
            frameBase64: captured.base64,
            frameMimeType: captured.mimeType,
            sourceMode,
            stepNumber: step,
            domElements: captured.domElements,
            history: historyRef.current,
          }),
        });

        if (!response.ok || !response.body) {
          let errText = `HTTP ${response.status}`;
          try {
            const errJson = (await response.json()) as { error?: string };
            if (errJson.error) errText = errJson.error;
          } catch {
            // Keep HTTP status message
          }
          throw new Error(errText);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            if (controller.signal.aborted || !isRunningRef.current) break;

            const evt = JSON.parse(line) as Record<string, unknown>;

            if (evt.type === "agent_start") {
              const id = Number(evt.agentId);
              activeAgentIdRef.current = id;
              setAgents((prev) =>
                prev.map((a) => (a.id === id ? { ...a, state: "working", lastSummary: "Procesando fotograma..." } : a))
              );
            } else if (evt.type === "agent_done") {
              const id = Number(evt.agentId);
              const latencyMs = typeof evt.latencyMs === "number" ? evt.latencyMs : null;
              const summary = typeof evt.summary === "string" ? evt.summary : "";
              const data = evt.data as Record<string, unknown> | undefined;
              const blocked = id === 3 && data && data.approved === false;

              setAgents((prev) =>
                prev.map((a) =>
                  a.id === id
                    ? {
                        ...a,
                        state: blocked ? "blocked" : "done",
                        lastLatencyMs: latencyMs,
                        lastSummary: summary,
                        lastData: data,
                        cyclesCompleted: a.cyclesCompleted + 1,
                      }
                    : a
                )
              );

              let level: LogLevel = "info";
              if (id === 3) level = "security";
              if (id === 4) level = "action";

              const coords =
                id === 4 && data && typeof data.x === "number" && typeof data.y === "number"
                  ? { x: Math.round(data.x), y: Math.round(data.y) }
                  : null;

              appendLog({
                step,
                agentId: id,
                source: `Agente ${id}`,
                level,
                phase:
                  id === 1
                    ? "Visión"
                    : id === 2
                      ? "Planificación"
                      : id === 3
                        ? "Seguridad"
                        : id === 4
                          ? "Ejecución"
                          : "Auditoría",
                actionSummary: summary,
                coordinates: coords,
                latencyMs,
                detail: summary,
                rawPayload: data,
                frameThumb: id === 1 ? thumb : undefined,
              });

              if (blocked) {
                notifyUser("Acción bloqueada por Seguridad", summary);
              }
            } else if (evt.type === "cycle_complete") {
              activeAgentIdRef.current = null;
              cycleExecution = (evt.execution as ExecutionCommand) ?? null;
              cycleAudit = (evt.audit as AuditResult) ?? null;
              if (cycleAudit) {
                setProgressPercent(cycleAudit.progressPercent);
              }
            } else if (evt.type === "cycle_error") {
              throw new Error(typeof evt.error === "string" ? evt.error : "Error en el ciclo de agentes.");
            }
          }
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          break;
        }
        cycleFailed = true;
        const msg = err instanceof Error ? err.message : "Error al comunicarse con el servidor.";
        setRunStatus("error");
        isRunningRef.current = false;
        activeAgentIdRef.current = null;
        setAgents((prev) => prev.map((a) => (a.state === "working" ? { ...a, state: "error" } : a)));
        appendLog({
          step,
          agentId: null,
          source: "Sistema",
          level: "error",
          phase: "Orquestación",
          actionSummary: "Ciclo interrumpido por error",
          detail: msg,
          frameThumb: thumb,
        });
      }

      if (cycleFailed || controller.signal.aborted || !isRunningRef.current) {
        break;
      }

      if (cycleExecution) {
        let actionResult = cycleExecution.executionNote;
        if (sourceMode === "workspace") {
          actionResult = await executeWorkspaceAction(cycleExecution, controller.signal);
        } else {
          setCursor({
            visible: true,
            x: cycleExecution.x,
            y: cycleExecution.y,
            label: `${cycleExecution.commandType} · ${cycleExecution.targetLabel}`,
            clicking: false,
            mode: cycleExecution.execute ? "moving" : "blocked",
          });
          actionResult = `Comando externo registrado (${cycleExecution.x}, ${cycleExecution.y}): ${cycleExecution.executionNote}`;
        }

        historyRef.current = [
          ...historyRef.current.slice(-10),
          {
            step,
            actionType: cycleExecution.commandType,
            targetLabel: cycleExecution.targetLabel,
            value: cycleExecution.value,
            result: actionResult,
          },
        ];

        if (cycleExecution.commandType === "done" || (cycleAudit && !cycleAudit.shouldContinue)) {
          isRunningRef.current = false;
          setRunStatus(cycleExecution.commandType === "blocked" ? "paused" : "completed");
          if (cycleExecution.commandType !== "blocked") {
            setProgressPercent(100);
          }
          appendLog({
            step,
            agentId: 5,
            source: "Agente 5",
            level: "system",
            phase: "Cierre",
            actionSummary:
              cycleExecution.commandType === "blocked"
                ? "Ejecución pausada por política de seguridad"
                : "Tarea marcada como completada",
            detail: cycleAudit?.logMessage || actionResult,
            frameThumb: thumb,
          });
          break;
        }
      }

      if (sourceMode === "upload") {
        isRunningRef.current = false;
        setRunStatus("completed");
        break;
      }

      const waited = await sleepWithAbort(captureIntervalMs, controller.signal);
      if (!waited) break;
    }

    if (step >= MAX_AUTONOMOUS_STEPS && isRunningRef.current) {
      isRunningRef.current = false;
      setRunStatus("paused");
      appendLog({
        step,
        agentId: null,
        source: "Sistema",
        level: "security",
        phase: "Límite",
        actionSummary: `Pausa automática tras ${MAX_AUTONOMOUS_STEPS} ciclos`,
        detail: "Puedes revisar el registro o reanudar con una nueva instrucción.",
      });
    }

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
  }, [
    appendLog,
    autonomousConsent,
    captureCurrentFrame,
    captureIntervalMs,
    executeWorkspaceAction,
    instruction,
    notifyUser,
    requestScreenPermission,
    screenPermission,
    sourceMode,
    uploadedFrameUrl,
  ]);

  const handleUploadFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : null;
      if (result) {
        setUploadedFrameUrl(result);
        setSourceMode("upload");
        appendLog({
          step: currentStepRef.current,
          agentId: null,
          source: "Sistema",
          level: "system",
          phase: "Captura",
          actionSummary: "Imagen cargada para análisis",
          detail: `Archivo: ${file.name} (${Math.round(file.size / 1024)} KB)`,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const resetSession = () => {
    if (isRunningRef.current) {
      haltWithEscape("Botón Detener");
    }
    setRunStatus("idle");
    setProgressPercent(0);
    setCurrentStep(0);
    setEscapeBanner(null);
    currentStepRef.current = 0;
    historyRef.current = [];
    setAgents((prev) => prev.map((a) => ({ ...a, state: "idle", lastSummary: "", lastLatencyMs: null })));
    setCursor((prev) => ({ ...prev, visible: false, clicking: false, mode: "idle" }));
  };

  const isRunning = runStatus === "running";
  const canStart = instruction.trim().length > 0 && autonomousConsent && !isRunning && backendAvailable !== false;

  const dedicatedReadyCount = useMemo(
    () => agents.filter((a) => a.keyMode === "dedicated").length,
    [agents]
  );

  const viewTitle =
    activeView === "operacion"
      ? "Operación en vivo"
      : activeView === "entorno"
        ? "Entorno vivo"
        : activeView === "registro"
          ? "Registro en tiempo real"
          : "GitHub y despliegue";

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Left Sidebar */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col bg-white border-r border-slate-200">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <a
            href="#operacion"
            onClick={(e) => {
              e.preventDefault();
              setActiveView("operacion");
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
          >
            Centinela
          </a>
        </div>

        <nav className="p-3 space-y-1 flex-1" aria-label="Navegación principal">
          <button
            type="button"
            onClick={() => setActiveView("operacion")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              activeView === "operacion"
                ? "bg-slate-100 text-slate-900"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <Activity className="w-4 h-4 shrink-0" />
            Operación
          </button>
          <button
            type="button"
            onClick={() => setActiveView("entorno")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              activeView === "entorno"
                ? "bg-slate-100 text-slate-900"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <LayoutGrid className="w-4 h-4 shrink-0" />
            Entorno vivo
          </button>
          <button
            type="button"
            onClick={() => setActiveView("registro")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              activeView === "registro"
                ? "bg-slate-100 text-slate-900"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <ListChecks className="w-4 h-4 shrink-0" />
            Registro
          </button>
          <button
            type="button"
            onClick={() => setActiveView("github")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              activeView === "github"
                ? "bg-slate-100 text-slate-900"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <GitBranch className="w-4 h-4 shrink-0" />
            GitHub
          </button>
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2">
          <p className="text-[11px] font-medium text-slate-500">Ranuras del servidor</p>
          <div className="space-y-1.5">
            {agents.map((a) => (
              <div key={a.id} className="flex items-center justify-between text-[11px]">
                <span className="font-mono text-slate-600">Clave {a.id}</span>
                <span
                  className={
                    a.keyMode === "dedicated"
                      ? "text-emerald-700 font-medium"
                      : a.keyMode === "shared_fallback"
                        ? "text-blue-700"
                        : "text-slate-400"
                  }
                >
                  {a.keyMode === "dedicated"
                    ? "Dedicada"
                    : a.keyMode === "shared_fallback"
                      ? "Respaldo"
                      : "Pendiente"}
                </span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 pt-1">
            {dedicatedReadyCount}/5 claves propias activas
          </p>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden font-bold text-slate-900 whitespace-nowrap">Centinela</span>
            <span className="text-sm text-slate-500 whitespace-nowrap truncate">
              <span className="hidden lg:inline">Centinela / </span>
              <span className="text-slate-900 font-medium">{viewTitle}</span>
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Compact mobile navigation */}
            <div className="flex lg:hidden items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveView("operacion")}
                className={`px-2 py-1 text-xs rounded whitespace-nowrap ${
                  activeView === "operacion" ? "bg-slate-100 text-slate-900 font-medium" : "text-slate-600"
                }`}
              >
                Operar
              </button>
              <button
                type="button"
                onClick={() => setActiveView("registro")}
                className={`px-2 py-1 text-xs rounded whitespace-nowrap ${
                  activeView === "registro" ? "bg-slate-100 text-slate-900 font-medium" : "text-slate-600"
                }`}
              >
                Registro
              </button>
              <button
                type="button"
                onClick={() => setActiveView("github")}
                className={`px-2 py-1 text-xs rounded whitespace-nowrap ${
                  activeView === "github" ? "bg-slate-100 text-slate-900 font-medium" : "text-slate-600"
                }`}
              >
                GitHub
              </button>
            </div>

            {isRunning ? (
              <button
                type="button"
                onClick={() => haltWithEscape("Botón Detener")}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Detener (Esc)
              </button>
            ) : (
              <button
                type="button"
                onClick={requestScreenPermission}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Monitor className="w-3.5 h-3.5" />
                Permitir pantalla
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Content */}
        <main className="flex-1 p-4 lg:p-6 space-y-5 max-w-[1480px] w-full mx-auto">
          {/* Emergency Escape Notice */}
          {escapeBanner && (
            <div
              role="alert"
              className="flex items-start justify-between gap-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Freno de emergencia activado</p>
                  <p className="mt-0.5 text-red-800">{escapeBanner}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEscapeBanner(null)}
                className="text-xs font-medium text-red-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Ocultar
              </button>
            </div>
          )}

          {/* Static / missing key notice */}
          {backendAvailable === false && (
            <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
              {backendMessage}
            </div>
          )}

          {/* VIEW: OPERACIÓN */}
          {activeView === "operacion" && (
            <>
              {/* Instruction Gate & Primary Controls */}
              <section className="bg-white border border-slate-200 rounded-lg p-4 lg:p-5 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <h1 className="text-lg font-semibold text-slate-900">Instrucción inicial obligatoria</h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Los cinco agentes no capturan ni actúan hasta que definas la orden y concedas permisos. Pulsa{" "}
                      <kbd className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-100 border border-slate-200 rounded text-slate-700">
                        Escape
                      </kbd>{" "}
                      en cualquier momento para frenar la acción.
                    </p>
                  </div>
                  <span className={`text-xs whitespace-nowrap ${getRunStatusClass(runStatus)}`}>
                    {getRunStatusLabel(runStatus)}
                  </span>
                </div>

                <div className="flex flex-col md:flex-row gap-3">
                  <textarea
                    rows={2}
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    disabled={isRunning}
                    placeholder="Escribe primero qué deben hacer los cinco agentes (ej: Filtra tareas de prioridad alta y aprueba el presupuesto)..."
                    className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:opacity-70 resize-none"
                  />
                  <div className="flex md:flex-col gap-2 shrink-0 justify-end">
                    {isRunning ? (
                      <button
                        type="button"
                        onClick={() => haltWithEscape("Botón Detener")}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        Frenar ahora (Esc)
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={startAutonomousRun}
                        disabled={!canStart}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Iniciar ejecución
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={resetSession}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reiniciar estado
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500">Ejemplos rápidos:</span>
                    {QUICK_INSTRUCTIONS.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        disabled={isRunning}
                        onClick={() => setInstruction(sample)}
                        className="text-left text-xs text-blue-700 hover:underline disabled:opacity-40 cursor-pointer"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Permission strip */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-800 font-medium">
                      <input
                        type="checkbox"
                        checked={autonomousConsent}
                        onChange={(e) => setAutonomousConsent(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                      />
                      <span>Autorizo la captura y control autónomo según esta instrucción</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-slate-600">
                    <button
                      type="button"
                      onClick={requestScreenPermission}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                    >
                      <Monitor className="w-3.5 h-3.5" />
                      <span>
                        Pantalla:{" "}
                        <strong
                          className={
                            screenPermission === "granted"
                              ? "text-emerald-700 font-medium"
                              : screenPermission === "denied"
                                ? "text-red-700 font-medium"
                                : "text-slate-900 font-medium"
                          }
                        >
                          {screenPermission === "granted"
                            ? "Concedido"
                            : screenPermission === "denied"
                              ? "Denegado"
                              : screenPermission === "unsupported"
                                ? "No disponible"
                                : "Pendiente"}
                        </strong>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={requestNotifications}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      <span>
                        Alertas:{" "}
                        <strong
                          className={
                            notificationPermission === "granted"
                              ? "text-emerald-700 font-medium"
                              : "text-slate-900 font-medium"
                          }
                        >
                          {notificationPermission === "granted"
                            ? "Activas"
                            : notificationPermission === "denied"
                              ? "Bloqueadas"
                              : "Opcional"}
                        </strong>
                      </span>
                    </button>

                    <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span>Cadencia:</span>
                      <select
                        value={captureIntervalMs}
                        onChange={(e) => setCaptureIntervalMs(Number(e.target.value))}
                        className="px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded text-slate-800 font-mono tabular-nums"
                      >
                        <option value={800}>0.8 s</option>
                        <option value={1400}>1.4 s</option>
                        <option value={2500}>2.5 s</option>
                        <option value={4000}>4.0 s</option>
                      </select>
                    </label>
                  </div>
                </div>
              </section>

              {/* Main 2-column split */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
                {/* Left Viewport */}
                <section className="xl:col-span-8 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
                      <button
                        type="button"
                        onClick={() => setSourceMode("workspace")}
                        className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                          sourceMode === "workspace"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Entorno vivo (control real)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSourceMode("screen");
                          if (screenPermission !== "granted") {
                            void requestScreenPermission();
                          }
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                          sourceMode === "screen"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Pantalla real compartida
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                          sourceMode === "upload"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <Upload className="w-3 h-3" />
                        Subir captura
                      </button>
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleUploadFile}
                      className="hidden"
                    />

                    <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {latestThumbUrl ? `Último fotograma · paso #${currentStep}` : "Sin capturas enviadas aún"}
                    </span>
                  </div>

                  {lastScreenError && sourceMode === "screen" && (
                    <div className="px-3.5 py-2.5 text-xs bg-amber-50 border border-amber-200 rounded-md text-amber-900">
                      {lastScreenError}
                    </div>
                  )}

                  <div className="flex-1 min-h-[430px]">
                    {sourceMode === "workspace" ? (
                      <InteractiveWorkspace
                        workspaceRef={workspaceRef}
                        state={workspaceState}
                        cursor={cursor}
                        onChangeFilter={(filter) =>
                          setWorkspaceState((prev) => ({
                            ...prev,
                            filter,
                            lastActionNotice: `Filtro cambiado manualmente a "${filter}".`,
                          }))
                        }
                        onTogglePriorityOnly={() =>
                          setWorkspaceState((prev) => ({ ...prev, priorityOnly: !prev.priorityOnly }))
                        }
                        onToggleBudgetApproved={() =>
                          setWorkspaceState((prev) => ({ ...prev, budgetApproved: !prev.budgetApproved }))
                        }
                        onToggleAutoArchive={() =>
                          setWorkspaceState((prev) => ({ ...prev, autoArchive: !prev.autoArchive }))
                        }
                        onSearchChange={(searchQuery) => setWorkspaceState((prev) => ({ ...prev, searchQuery }))}
                        onDraftTitleChange={(draftTitle) => setWorkspaceState((prev) => ({ ...prev, draftTitle }))}
                        onDraftPriorityChange={(draftPriority) =>
                          setWorkspaceState((prev) => ({ ...prev, draftPriority }))
                        }
                        onAddTask={() => applyWorkspaceTaskAdd()}
                        onCycleTaskStatus={cycleTaskStatus}
                      />
                    ) : sourceMode === "screen" ? (
                      <div className="relative w-full h-full min-h-[430px] bg-slate-900 rounded-lg border border-slate-200 overflow-hidden flex items-center justify-center">
                        <video
                          ref={videoRef}
                          autoPlay
                          playsInline
                          muted
                          className={`w-full h-full object-contain ${screenPermission === "granted" ? "block" : "hidden"}`}
                        />
                        {screenPermission !== "granted" && (
                          <div className="p-8 text-center max-w-md space-y-3">
                            <Monitor className="w-8 h-8 text-slate-400 mx-auto" />
                            <h3 className="text-sm font-semibold text-white">Compartir pantalla para análisis en vivo</h3>
                            <p className="text-xs text-slate-300 leading-relaxed">
                              Concede el permiso del navegador para que los cinco agentes inspeccionen fotogramas reales de tu pantalla o ventana y registren las coordenadas de acción recomendadas.
                            </p>
                            <button
                              type="button"
                              onClick={requestScreenPermission}
                              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-white text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                            >
                              Solicitar permiso de pantalla
                            </button>
                          </div>
                        )}
                        {cursor.visible && screenPermission === "granted" && (
                          <div
                            className="pointer-events-none absolute w-5 h-5 rounded-full border-2 border-blue-400 bg-blue-500/20"
                            style={{
                              left: `${cursor.x / 10}%`,
                              top: `${cursor.y / 10}%`,
                              transform: "translate(-50%, -50%)",
                            }}
                          />
                        )}
                      </div>
                    ) : (
                      <div className="relative w-full h-full min-h-[430px] bg-slate-100 rounded-lg border border-slate-200 overflow-hidden flex items-center justify-center">
                        {uploadedFrameUrl ? (
                          <>
                            <img
                              ref={uploadImgRef}
                              src={uploadedFrameUrl}
                              alt="Captura subida por el usuario"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain max-h-[500px]"
                            />
                            {cursor.visible && (
                              <div
                                className="pointer-events-none absolute w-5 h-5 rounded-full border-2 border-blue-700 bg-blue-600/20"
                                style={{
                                  left: `${cursor.x / 10}%`,
                                  top: `${cursor.y / 10}%`,
                                  transform: "translate(-50%, -50%)",
                                }}
                              />
                            )}
                          </>
                        ) : (
                          <div className="text-center p-8 space-y-3">
                            <Upload className="w-8 h-8 text-slate-400 mx-auto" />
                            <p className="text-xs text-slate-600">Selecciona una imagen de pantalla para analizarla con los cinco agentes.</p>
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                            >
                              Elegir archivo
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </section>

                {/* Right: 5 Gemini Agents */}
                <div className="xl:col-span-4">
                  <AgentPipelinePanel
                    agents={agents}
                    currentStep={currentStep}
                    progressPercent={progressPercent}
                    activeModel={activeModel}
                  />
                </div>
              </div>

              {/* Quiet Security & Server Status Line */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 px-1">
                <div className="inline-flex items-center gap-1.5">
                  {backendAvailable ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <span>{backendMessage || "Comprobando ranuras de Gemini en el servidor..."}</span>
                </div>
                <span className="font-mono tabular-nums">
                  Freno rápido: <strong className="text-slate-700">Escape</strong>
                </span>
              </div>

              {/* Full-width Real-time Log */}
              <AuditLogTable
                logs={logs}
                instruction={instruction}
                onClearLogs={() => setLogs([])}
                compact
              />
            </>
          )}

          {/* VIEW: ENTORNO VIVO */}
          {activeView === "entorno" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg font-semibold text-slate-900">Entorno vivo interactivo</h1>
                  <p className="text-xs text-slate-500">
                    Manipula directamente el tablero o vuelve a Operación para que los cinco agentes lo controlen de forma autónoma.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSourceMode("workspace");
                    setActiveView("operacion");
                  }}
                  className="px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                >
                  Controlar desde Operación
                </button>
              </div>
              <InteractiveWorkspace
                workspaceRef={workspaceRef}
                state={workspaceState}
                cursor={cursor}
                onChangeFilter={(filter) =>
                  setWorkspaceState((prev) => ({
                    ...prev,
                    filter,
                    lastActionNotice: `Filtro cambiado manualmente a "${filter}".`,
                  }))
                }
                onTogglePriorityOnly={() =>
                  setWorkspaceState((prev) => ({ ...prev, priorityOnly: !prev.priorityOnly }))
                }
                onToggleBudgetApproved={() =>
                  setWorkspaceState((prev) => ({ ...prev, budgetApproved: !prev.budgetApproved }))
                }
                onToggleAutoArchive={() =>
                  setWorkspaceState((prev) => ({ ...prev, autoArchive: !prev.autoArchive }))
                }
                onSearchChange={(searchQuery) => setWorkspaceState((prev) => ({ ...prev, searchQuery }))}
                onDraftTitleChange={(draftTitle) => setWorkspaceState((prev) => ({ ...prev, draftTitle }))}
                onDraftPriorityChange={(draftPriority) =>
                  setWorkspaceState((prev) => ({ ...prev, draftPriority }))
                }
                onAddTask={() => applyWorkspaceTaskAdd()}
                onCycleTaskStatus={cycleTaskStatus}
              />
            </div>
          )}

          {/* VIEW: REGISTRO */}
          {activeView === "registro" && (
            <AuditLogTable logs={logs} instruction={instruction} onClearLogs={() => setLogs([])} />
          )}

          {/* VIEW: GITHUB */}
          {activeView === "github" && <GitHubDeployView />}
        </main>
      </div>
    </div>
  );
}
