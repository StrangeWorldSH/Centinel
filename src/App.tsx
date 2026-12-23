import React, { useCallback, useEffect, useRef, useState } from "react";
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
  AuditResult,
  CursorOverlayState,
  DomElementSummary,
  ExecutionCommand,
  HistoryEntry,
  KeyPoolSnapshot,
  LogEntry,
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
import { KeyRotationPanel } from "./components/KeyRotationPanel";
import { AuditLogTable } from "./components/AuditLogTable";
import { GitHubDeployView } from "./components/GitHubDeployView";

type NavView = "operacion" | "entorno" | "registro" | "github";

const MAX_AUTONOMOUS_STEPS = 12;

const DEFAULT_POOL: KeyPoolSnapshot = {
  model: "gemini-helium",
  activeKeyId: 1,
  totalRotations: 0,
  configuredCount: 0,
  dedicatedCount: 0,
  slots: [1, 2, 3, 4, 5].map((id) => ({
    id,
    envVar: `GEMINI_API_KEY_${id}`,
    label: `Clave ${id}`,
    keyMode: "missing",
    health: "missing",
    totalCalls: 0,
    successCount: 0,
    failureCount: 0,
    lastError: null,
    lastLatencyMs: null,
    cooldownUntil: null,
    lastUsedAt: null,
  })),
};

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

  const [pool, setPool] = useState<KeyPoolSnapshot>(DEFAULT_POOL);
  const [attemptingKeyId, setAttemptingKeyId] = useState<number | null>(null);
  const [lastDecisionSummary, setLastDecisionSummary] = useState("");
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

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const uploadImgRef = useRef<HTMLImageElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const workspaceStateRef = useRef<WorkspaceState>(workspaceState);
  workspaceStateRef.current = workspaceState;

  const isRunningRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const attemptingKeyIdRef = useRef<number | null>(null);
  const cycleStartEpochRef = useRef<number>(0);
  const currentStepRef = useRef<number>(0);
  const historyRef = useRef<HistoryEntry[]>([]);
  const lastFrameThumbRef = useRef<string>("");

  const appendLog = useCallback((entry: Omit<LogEntry, "id" | "timestamp" | "epochMs">) => {
    const now = new Date();
    const full: LogEntry = {
      ...entry,
      id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: formatExactTimestamp(now),
      epochMs: now.getTime(),
    };
    setLogs((prev) => [full, ...prev].slice(0, 400));
  }, []);

  useEffect(() => {
    if (videoRef.current && mediaStreamRef.current) {
      if (videoRef.current.srcObject !== mediaStreamRef.current) {
        videoRef.current.srcObject = mediaStreamRef.current;
      }
      videoRef.current.play().catch(() => undefined);
    }
  }, [activeView, sourceMode, screenPermission]);

  const updateBackendSummary = useCallback((snapshot: KeyPoolSnapshot) => {
    if (snapshot.configuredCount === 0) {
      setBackendMessage("El servidor está activo, pero faltan claves GEMINI_API_KEY en Settings > Secrets.");
    } else if (snapshot.dedicatedCount === 0) {
      setBackendMessage(
        `Clave ${snapshot.activeKeyId} activa usando respaldo compartido. Define GEMINI_API_KEY_1..5 para rotación independiente.`
      );
    } else {
      setBackendMessage(
        `Clave ${snapshot.activeKeyId} activa · ${snapshot.dedicatedCount}/5 claves independientes listas para rotación automática.`
      );
    }
  }, []);

  const fetchPoolStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/keys/status", { method: "GET" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as KeyPoolSnapshot;
      setBackendAvailable(true);
      setPool(data);
      updateBackendSummary(data);
    } catch {
      setBackendAvailable(false);
      setBackendMessage(
        "Modo estático detectado (como GitHub Pages). Inicia el servidor Express incluido para activar Gemini con rotación automática."
      );
    }
  }, [updateBackendSummary]);

  useEffect(() => {
    void fetchPoolStatus();
  }, [fetchPoolStatus]);

  const handleManualRotate = useCallback(async () => {
    try {
      const res = await fetch("/api/keys/rotate", { method: "POST" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        previousKeyId: number;
        nextKeyId: number;
        pool: KeyPoolSnapshot;
      };
      setPool(data.pool);
      updateBackendSummary(data.pool);
      appendLog({
        step: currentStepRef.current,
        keyId: data.nextKeyId,
        source: `Clave ${data.nextKeyId}`,
        level: "rotation",
        phase: "Rotación manual",
        actionSummary: `Conmutó manualmente de Clave ${data.previousKeyId} a Clave ${data.nextKeyId}`,
        detail: `Nueva clave activa: GEMINI_API_KEY_${data.nextKeyId}`,
      });
    } catch {
      // Ignore in static mode
    }
  }, [appendLog, updateBackendSummary]);

  const handleResetPool = useCallback(async () => {
    try {
      const res = await fetch("/api/keys/reset", { method: "POST" });
      if (!res.ok) return;
      const data = (await res.json()) as KeyPoolSnapshot;
      setPool(data);
      updateBackendSummary(data);
      appendLog({
        step: currentStepRef.current,
        keyId: data.activeKeyId,
        source: "Sistema",
        level: "system",
        phase: "Pool de claves",
        actionSummary: `Rotación reiniciada a Clave ${data.activeKeyId}`,
        detail: "Se limpiaron pausas temporales y se volvió a la primera clave disponible.",
      });
    } catch {
      // Ignore in static mode
    }
  }, [appendLog, updateBackendSummary]);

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
        keyId: null,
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
            keyId: null,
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
        keyId: null,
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
        keyId: null,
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
        keyId: null,
        source: "Sistema",
        level: "system",
        phase: "Permisos",
        actionSummary: `Notificaciones: ${result === "granted" ? "concedidas" : "rechazadas"}`,
        detail: "Se usarán para avisar cuando Escape detenga la ejecución o falle una clave.",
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
      const activeKey = attemptingKeyIdRef.current ?? pool.activeKeyId;
      const elapsedMs = cycleStartEpochRef.current > 0 ? Date.now() - cycleStartEpochRef.current : 0;

      isRunningRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      attemptingKeyIdRef.current = null;
      setAttemptingKeyId(null);

      setRunStatus("halted_escape");
      setCursor((prev) => ({
        ...prev,
        clicking: false,
        mode: "halted",
        label: "Frenado (Esc)",
      }));

      const bannerMsg = wasRunning
        ? `Acción frenada al instante (${triggerLabel}) en el paso #${currentStepRef.current} usando la Clave ${activeKey} (${elapsedMs} ms transcurridos).`
        : `Freno de seguridad activado (${triggerLabel}). Ninguna acción autónoma está en curso.`;

      setEscapeBanner(bannerMsg);

      appendLog({
        step: currentStepRef.current,
        keyId: null,
        source: triggerLabel === "Tecla Escape" ? "Escape" : "Usuario",
        level: "escape",
        phase: "Freno de emergencia",
        actionSummary: bannerMsg,
        latencyMs: elapsedMs > 0 ? elapsedMs : null,
        detail: [
          `Disparador: ${triggerLabel}`,
          `Estado previo: ${wasRunning ? "Ejecución autónoma activa" : "En espera"}`,
          `Clave activa al frenar: Clave ${activeKey}`,
          `Pasos completados: ${currentStepRef.current}`,
          `Instrucción congelada: ${instruction.trim() || "(vacía)"}`,
        ].join("\n"),
        frameThumb: lastFrameThumbRef.current || undefined,
      });

      if (wasRunning) {
        notifyUser("Centinela detenido por Escape", bannerMsg);
      }
    },
    [appendLog, instruction, notifyUser, pool.activeKeyId]
  );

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

      const moved = await sleepWithAbort(300, signal);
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

      await sleepWithAbort(320, signal);
      setCursor((prev) => ({ ...prev, clicking: false, mode: "idle" }));
      return resultNote;
    },
    [applyWorkspaceTaskAdd, cycleTaskStatus]
  );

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
        keyId: null,
        source: "Sistema",
        level: "security",
        phase: "Validación",
        actionSummary: "Instrucción obligatoria faltante",
        detail: "Escribe primero una instrucción antes de iniciar la ejecución autónoma.",
      });
      return;
    }

    if (!autonomousConsent) {
      appendLog({
        step: 0,
        keyId: null,
        source: "Sistema",
        level: "security",
        phase: "Permisos",
        actionSummary: "Autorización de control pendiente",
        detail: "Marca la casilla de autorización explícita antes de iniciar.",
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
      keyId: pool.activeKeyId,
      source: "Sistema",
      level: "system",
      phase: "Inicio",
      actionSummary: `Ejecución iniciada con Clave ${pool.activeKeyId}`,
      detail: `Instrucción: "${trimmedInstruction}" · Si una clave falla, rotará automáticamente a la siguiente. Pulsa Escape para frenar.`,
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
          keyId: null,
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

            if (evt.type === "attempt_start") {
              const id = Number(evt.keyId);
              attemptingKeyIdRef.current = id;
              setAttemptingKeyId(id);
              if (evt.pool) {
                setPool(evt.pool as KeyPoolSnapshot);
              }
            } else if (evt.type === "key_rotated") {
              const failedKeyId = Number(evt.failedKeyId);
              const nextKeyId = evt.nextKeyId != null ? Number(evt.nextKeyId) : null;
              const reason = typeof evt.reason === "string" ? evt.reason : "Error en la clave";
              const latencyMs = typeof evt.latencyMs === "number" ? evt.latencyMs : null;

              if (evt.pool) {
                const updatedPool = evt.pool as KeyPoolSnapshot;
                setPool(updatedPool);
                updateBackendSummary(updatedPool);
              }

              appendLog({
                step,
                keyId: failedKeyId,
                source: `Clave ${failedKeyId}`,
                level: "rotation",
                phase: "Rotación automática",
                actionSummary: nextKeyId
                  ? `Falló Clave ${failedKeyId} → cambiando a Clave ${nextKeyId}`
                  : `Falló Clave ${failedKeyId} (sin más claves disponibles)`,
                latencyMs,
                detail: `${reason}${nextKeyId ? ` Reintentando el mismo fotograma con Clave ${nextKeyId}.` : ""}`,
                rawPayload: evt,
              });

              if (nextKeyId) {
                notifyUser(
                  "Centinela rotó de clave",
                  `Clave ${failedKeyId} falló (${reason}). Continuando con Clave ${nextKeyId}.`
                );
              }
            } else if (evt.type === "cycle_complete") {
              const keyId = Number(evt.keyId);
              const latencyMs = typeof evt.latencyMs === "number" ? evt.latencyMs : null;
              const sceneSummary = typeof evt.sceneSummary === "string" ? evt.sceneSummary : "";
              const safety = evt.safety as { approved: boolean; riskLevel: string; reason: string } | undefined;
              cycleExecution = (evt.execution as ExecutionCommand) ?? null;
              cycleAudit = (evt.audit as AuditResult) ?? null;
              attemptingKeyIdRef.current = null;
              setAttemptingKeyId(null);

              if (evt.pool) {
                const updatedPool = evt.pool as KeyPoolSnapshot;
                setPool(updatedPool);
                updateBackendSummary(updatedPool);
              }

              if (cycleAudit) {
                setProgressPercent(cycleAudit.progressPercent);
                setLastDecisionSummary(cycleAudit.logMessage);
              }

              const blocked = safety && !safety.approved;
              appendLog({
                step,
                keyId,
                source: `Clave ${keyId}`,
                level: blocked ? "security" : "action",
                phase: blocked ? "Seguridad" : cycleExecution?.commandType.toUpperCase() || "Acción",
                actionSummary: cycleAudit?.logMessage || cycleExecution?.executionNote || sceneSummary,
                coordinates: cycleExecution ? { x: cycleExecution.x, y: cycleExecution.y } : null,
                latencyMs,
                detail: [
                  `Visión: ${sceneSummary}`,
                  safety ? `Seguridad (${safety.riskLevel}): ${safety.reason}` : "",
                  cycleExecution
                    ? `Comando: ${cycleExecution.commandType} → ${cycleExecution.targetLabel} (${cycleExecution.x}, ${cycleExecution.y})`
                    : "",
                  evt.rotatedFrom ? `Completado tras rotar desde Clave ${String(evt.rotatedFrom)}.` : "",
                ]
                  .filter(Boolean)
                  .join("\n"),
                rawPayload: { sceneSummary, safety, execution: cycleExecution, audit: cycleAudit },
                frameThumb: thumb,
              });

              if (blocked && safety) {
                notifyUser("Acción bloqueada por seguridad", safety.reason);
              }
            } else if (evt.type === "cycle_error") {
              if (evt.pool) {
                const updatedPool = evt.pool as KeyPoolSnapshot;
                setPool(updatedPool);
                updateBackendSummary(updatedPool);
              }
              throw new Error(typeof evt.error === "string" ? evt.error : "Error en todas las claves.");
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
        attemptingKeyIdRef.current = null;
        setAttemptingKeyId(null);
        appendLog({
          step,
          keyId: null,
          source: "Sistema",
          level: "error",
          phase: "Rotación agotada",
          actionSummary: "Ciclo detenido por error",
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
            keyId: pool.activeKeyId,
            source: "Sistema",
            level: "system",
            phase: "Cierre",
            actionSummary:
              cycleExecution.commandType === "blocked"
                ? "Ejecución pausada por seguridad"
                : "Instrucción completada",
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
        keyId: null,
        source: "Sistema",
        level: "security",
        phase: "Límite",
        actionSummary: `Pausa automática tras ${MAX_AUTONOMOUS_STEPS} ciclos`,
        detail: "Revisa el registro o continúa con una nueva instrucción.",
      });
    }

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
    attemptingKeyIdRef.current = null;
    setAttemptingKeyId(null);
  }, [
    appendLog,
    autonomousConsent,
    captureCurrentFrame,
    captureIntervalMs,
    executeWorkspaceAction,
    instruction,
    notifyUser,
    pool.activeKeyId,
    requestScreenPermission,
    screenPermission,
    sourceMode,
    updateBackendSummary,
    uploadedFrameUrl,
  ]);

  const handleUploadFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : null;
      if (result) {
        setUploadedFrameUrl(result);
        setSourceMode("upload");
        appendLog({
          step: currentStepRef.current,
          keyId: null,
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
    setLastDecisionSummary("");
    currentStepRef.current = 0;
    historyRef.current = [];
    setCursor((prev) => ({ ...prev, visible: false, clicking: false, mode: "idle" }));
  };

  const isRunning = runStatus === "running";
  const canStart = instruction.trim().length > 0 && autonomousConsent && !isRunning && backendAvailable !== false;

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
          <p className="text-[11px] font-medium text-slate-500">Cola de rotación</p>
          <div className="space-y-1.5">
            {pool.slots.map((slot) => (
              <div key={slot.id} className="flex items-center justify-between text-[11px]">
                <span className="font-mono text-slate-700">
                  {slot.label}
                  {slot.id === pool.activeKeyId && slot.keyMode !== "missing" ? " *" : ""}
                </span>
                <span
                  className={
                    slot.health === "active"
                      ? "text-emerald-700 font-medium"
                      : slot.health === "cooldown"
                        ? "text-amber-700 font-medium"
                        : slot.health === "invalid"
                          ? "text-red-700 font-medium"
                          : slot.keyMode === "shared_fallback"
                            ? "text-blue-700"
                            : slot.keyMode === "dedicated"
                              ? "text-slate-600"
                              : "text-slate-400"
                  }
                >
                  {slot.health === "active"
                    ? "Activa"
                    : slot.health === "cooldown"
                      ? "En pausa"
                      : slot.health === "invalid"
                        ? "Inválida"
                        : slot.keyMode === "shared_fallback"
                          ? "Respaldo"
                          : slot.keyMode === "dedicated"
                            ? "Reserva"
                            : "Pendiente"}
                </span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 pt-1 font-mono tabular-nums">
            Rotaciones: {pool.totalRotations}
          </p>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden font-bold text-slate-900 whitespace-nowrap">Centinela</span>
            <span className="text-sm text-slate-500 whitespace-nowrap truncate">
              <span className="hidden lg:inline">Centinela / </span>
              <span className="text-slate-900 font-medium">{viewTitle}</span>
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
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

        <main className="flex-1 p-4 lg:p-6 space-y-5 max-w-[1480px] w-full mx-auto">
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

          {backendAvailable === false && (
            <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
              {backendMessage}
            </div>
          )}

          {activeView === "operacion" && (
            <>
              <section className="bg-white border border-slate-200 rounded-lg p-4 lg:p-5 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div>
                    <h1 className="text-lg font-semibold text-slate-900">Instrucción inicial obligatoria</h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Una sola clave Gemini analiza la pantalla, valida seguridad y ejecuta la acción. Si falla, pasa automáticamente a la siguiente clave. Pulsa{" "}
                      <kbd className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-100 border border-slate-200 rounded text-slate-700">
                        Escape
                      </kbd>{" "}
                      para frenar al instante.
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
                    placeholder="Escribe primero qué debe hacer el sistema (ej: Filtra tareas de prioridad alta y aprueba el presupuesto)..."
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

                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-800 font-medium">
                    <input
                      type="checkbox"
                      checked={autonomousConsent}
                      onChange={(e) => setAutonomousConsent(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span>Autorizo la captura y control autónomo según esta instrucción</span>
                  </label>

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

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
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
                              Concede el permiso del navegador para que la clave activa inspeccione tu pantalla o ventana y registre las coordenadas recomendadas.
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
                            <p className="text-xs text-slate-600">
                              Selecciona una imagen de pantalla para analizarla con la clave activa.
                            </p>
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

                <div className="xl:col-span-4">
                  <KeyRotationPanel
                    pool={pool}
                    currentStep={currentStep}
                    progressPercent={progressPercent}
                    isRunning={isRunning}
                    attemptingKeyId={attemptingKeyId}
                    lastDecisionSummary={lastDecisionSummary}
                    onManualRotate={() => void handleManualRotate()}
                    onResetPool={() => void handleResetPool()}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 px-1">
                <div className="inline-flex items-center gap-1.5">
                  {backendAvailable ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <span>{backendMessage || "Comprobando cola de claves Gemini en el servidor..."}</span>
                </div>
                <span className="font-mono tabular-nums">
                  Freno rápido: <strong className="text-slate-700">Escape</strong>
                </span>
              </div>

              <AuditLogTable logs={logs} instruction={instruction} onClearLogs={() => setLogs([])} compact />
            </>
          )}

          {activeView === "entorno" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg font-semibold text-slate-900">Entorno vivo interactivo</h1>
                  <p className="text-xs text-slate-500">
                    Manipula directamente el tablero o vuelve a Operación para que la clave activa lo controle de forma autónoma.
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

          {activeView === "registro" && (
            <AuditLogTable logs={logs} instruction={instruction} onClearLogs={() => setLogs([])} />
          )}

          {activeView === "github" && <GitHubDeployView />}
        </main>
      </div>
    </div>
  );
}
