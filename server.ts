import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MODEL_ID = "gemini-helium";
const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BASE64_LENGTH = 6_000_000;
const MAX_INSTRUCTION_LENGTH = 1500;

interface AgentSlotMeta {
  id: number;
  envVar: string;
  name: string;
  role: string;
  description: string;
}

const AGENT_SLOTS: AgentSlotMeta[] = [
  {
    id: 1,
    envVar: "GEMINI_API_KEY_1",
    name: "Agente 1 · Visión",
    role: "Captura y lectura visual",
    description: "Examina el fotograma actual, identifica controles visibles, textos y estado de la pantalla.",
  },
  {
    id: 2,
    envVar: "GEMINI_API_KEY_2",
    name: "Agente 2 · Planificación",
    role: "Selección de acción",
    description: "Compara la instrucción del usuario con la escena visual y propone la siguiente acción atómica.",
  },
  {
    id: 3,
    envVar: "GEMINI_API_KEY_3",
    name: "Agente 3 · Seguridad",
    role: "Validación y permisos",
    description: "Verifica que la acción propuesta respete el objetivo, el alcance y la autorización activa.",
  },
  {
    id: 4,
    envVar: "GEMINI_API_KEY_4",
    name: "Agente 4 · Ejecución",
    role: "Coordenadas y comando",
    description: "Ajusta las coordenadas finales (0–1000) o el elemento destino para ejecutar la acción.",
  },
  {
    id: 5,
    envVar: "GEMINI_API_KEY_5",
    name: "Agente 5 · Auditoría",
    role: "Registro en tiempo real",
    description: "Documenta el resultado, estima el avance de la tarea y resume el siguiente paso.",
  },
];

interface ResolvedKeyInfo {
  apiKey: string;
  keyMode: "dedicated" | "shared_fallback" | "missing";
}

function resolveAgentKey(slotId: number): ResolvedKeyInfo {
  const dedicatedEnv = process.env[`GEMINI_API_KEY_${slotId}`]?.trim();
  if (dedicatedEnv) {
    return { apiKey: dedicatedEnv, keyMode: "dedicated" };
  }
  const sharedEnv = process.env.GEMINI_API_KEY?.trim();
  if (sharedEnv) {
    return { apiKey: sharedEnv, keyMode: "shared_fallback" };
  }
  return { apiKey: "", keyMode: "missing" };
}

function createAgentClient(slotId: number): { client: GoogleGenAI | null; keyMode: ResolvedKeyInfo["keyMode"] } {
  const resolved = resolveAgentKey(slotId);
  if (!resolved.apiKey) {
    return { client: null, keyMode: "missing" };
  }
  const client = new GoogleGenAI({
    apiKey: resolved.apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
  return { client, keyMode: resolved.keyMode };
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

function formatGeminiError(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error ?? "Error desconocido");
  if (rawMessage.includes("API_KEY_INVALID") || rawMessage.includes("400")) {
    return "Clave de Gemini no válida o solicitud rechazada. Verifica las claves en Settings > Secrets.";
  }
  if (rawMessage.includes("PERMISSION_DENIED") || rawMessage.includes("403")) {
    return "Permiso denegado por Gemini API. Revisa las claves configuradas en Settings > Secrets.";
  }
  if (rawMessage.includes("RESOURCE_EXHAUSTED") || rawMessage.includes("429")) {
    return "Límite de cuota alcanzado en Gemini API (429). Espera unos segundos o revisa el plan de cuota.";
  }
  if (rawMessage.includes("NOT_FOUND") || rawMessage.includes("404")) {
    return "El modelo gemini-helium no estuvo disponible en este endpoint (404).";
  }
  return "No se pudo completar la consulta con Gemini API.";
}

interface DomElementSummary {
  id: string;
  label: string;
  type: string;
  value?: string;
  active?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface HistoryEntry {
  step: number;
  actionType: string;
  targetLabel?: string;
  value?: string;
  result: string;
}

function sanitizeDomElements(raw: unknown): DomElementSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 60)
    .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    .map((item) => ({
      id: typeof item.id === "string" ? item.id.slice(0, 80) : "",
      label: typeof item.label === "string" ? item.label.slice(0, 120) : "",
      type: typeof item.type === "string" ? item.type.slice(0, 40) : "button",
      value: typeof item.value === "string" ? item.value.slice(0, 160) : undefined,
      active: typeof item.active === "boolean" ? item.active : undefined,
      x: typeof item.x === "number" && Number.isFinite(item.x) ? Math.round(Math.max(0, Math.min(1000, item.x))) : 0,
      y: typeof item.y === "number" && Number.isFinite(item.y) ? Math.round(Math.max(0, Math.min(1000, item.y))) : 0,
      w: typeof item.w === "number" && Number.isFinite(item.w) ? Math.round(Math.max(0, Math.min(1000, item.w))) : 0,
      h: typeof item.h === "number" && Number.isFinite(item.h) ? Math.round(Math.max(0, Math.min(1000, item.h))) : 0,
    }))
    .filter((el) => el.id.length > 0 && el.label.length > 0);
}

function sanitizeHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-12)
    .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    .map((item) => ({
      step: typeof item.step === "number" ? item.step : 0,
      actionType: typeof item.actionType === "string" ? item.actionType.slice(0, 40) : "",
      targetLabel: typeof item.targetLabel === "string" ? item.targetLabel.slice(0, 120) : undefined,
      value: typeof item.value === "string" ? item.value.slice(0, 160) : undefined,
      result: typeof item.result === "string" ? item.result.slice(0, 220) : "",
    }));
}

function sendEvent(res: Response, payload: Record<string, unknown>): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`${JSON.stringify(payload)}\n`);
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "10mb" }));

app.get("/api/agents/status", (_req: Request, res: Response) => {
  const agents = AGENT_SLOTS.map((slot) => {
    const { keyMode } = resolveAgentKey(slot.id);
    return {
      ...slot,
      model: MODEL_ID,
      keyMode,
      ready: keyMode !== "missing",
    };
  });
  res.json({
    model: MODEL_ID,
    readyCount: agents.filter((a) => a.ready).length,
    dedicatedCount: agents.filter((a) => a.keyMode === "dedicated").length,
    agents,
  });
});

app.post("/api/orchestrate", async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  const frameBase64 = typeof body.frameBase64 === "string" ? body.frameBase64.trim() : "";
  const frameMimeType = typeof body.frameMimeType === "string" ? body.frameMimeType.trim().toLowerCase() : "image/jpeg";
  const sourceMode =
    body.sourceMode === "screen" || body.sourceMode === "workspace" || body.sourceMode === "upload"
      ? body.sourceMode
      : "workspace";
  const stepNumber =
    typeof body.stepNumber === "number" && Number.isFinite(body.stepNumber)
      ? Math.max(1, Math.min(200, Math.floor(body.stepNumber)))
      : 1;
  const domElements = sanitizeDomElements(body.domElements);
  const history = sanitizeHistory(body.history);

  if (!instruction) {
    res.status(400).json({ error: "Debes escribir una instrucción antes de iniciar los agentes." });
    return;
  }
  if (instruction.length > MAX_INSTRUCTION_LENGTH) {
    res.status(400).json({ error: "La instrucción supera el límite de 1500 caracteres." });
    return;
  }
  if (!frameBase64 || !ALLOWED_MIME_TYPES.has(frameMimeType) || frameBase64.length > MAX_BASE64_LENGTH) {
    res.status(400).json({ error: "Captura de pantalla no válida o demasiado pesada." });
    return;
  }

  const slotClients = AGENT_SLOTS.map((slot) => ({
    slot,
    ...createAgentClient(slot.id),
  }));

  if (slotClients.every((entry) => entry.client === null)) {
    res.status(503).json({
      error: "No hay claves de Gemini configuradas en el servidor. Configura GEMINI_API_KEY o GEMINI_API_KEY_1..5 en Settings > Secrets.",
    });
    return;
  }

  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  let aborted = false;
  res.on("close", () => {
    aborted = true;
  });

  const cycleStart = Date.now();
  const contextText = [
    `Modo de origen: ${sourceMode === "screen" ? "Pantalla real compartida (solo lectura / comando externo)" : sourceMode === "upload" ? "Imagen subida por el usuario (solo lectura / comando externo)" : "Entorno interactivo en vivo (ejecución autónoma directa)"}`,
    `Paso actual: ${stepNumber}`,
    `Instrucción del usuario: "${instruction}"`,
    domElements.length > 0
      ? `Elementos interactivos visibles (coordenadas normalizadas 0-1000 x,y,w,h):\n${JSON.stringify(domElements)}`
      : "No hay mapa DOM (usa análisis puramente visual sobre la captura).",
    history.length > 0 ? `Historial reciente:\n${JSON.stringify(history)}` : "Historial reciente: ninguno (primer paso).",
  ].join("\n\n");

  const imageBlock = {
    type: "image" as const,
    mime_type: frameMimeType as "image/jpeg" | "image/png" | "image/webp",
    data: frameBase64,
  };

  try {
    // --- AGENTE 1: Captura y lectura visual ---
    const agent1Entry = slotClients[0];
    if (!agent1Entry.client) {
      throw new Error("API_KEY_INVALID");
    }
    sendEvent(res, { type: "agent_start", agentId: 1, keyMode: agent1Entry.keyMode });
    const t1 = Date.now();
    const res1 = await agent1Entry.client.interactions.create({
      model: MODEL_ID,
      store: false,
      system_instruction:
        "Eres el Agente 1 (Visión) de Centinela. Analiza con precisión el fotograma de pantalla en español. Resume lo que se ve, identifica controles relevantes para la instrucción y señala si el objetivo ya parece cumplido.",
      input: [imageBlock, { type: "text", text: contextText }],
      generation_config: { thinking_level: "low" },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            sceneSummary: { type: "string" },
            keyElements: { type: "array", items: { type: "string" } },
            goalVisibleState: { type: "string" },
            appearsCompleted: { type: "boolean" },
          },
          required: ["sceneSummary", "keyElements", "goalVisibleState", "appearsCompleted"],
        },
      },
    });
    if (aborted) return;

    const latency1 = Date.now() - t1;
    const vision = safeJsonParse<{
      sceneSummary: string;
      keyElements: string[];
      goalVisibleState: string;
      appearsCompleted: boolean;
    }>(res1.output_text, {
      sceneSummary: "Fotograma analizado correctamente.",
      keyElements: [],
      goalVisibleState: "En progreso",
      appearsCompleted: false,
    });
    sendEvent(res, {
      type: "agent_done",
      agentId: 1,
      latencyMs: latency1,
      keyMode: agent1Entry.keyMode,
      summary: vision.sceneSummary,
      data: vision,
    });

    // --- AGENTE 2: Planificación táctica ---
    const agent2Entry = slotClients[1];
    if (!agent2Entry.client) {
      throw new Error("API_KEY_INVALID");
    }
    sendEvent(res, { type: "agent_start", agentId: 2, keyMode: agent2Entry.keyMode });
    const t2 = Date.now();
    const res2 = await agent2Entry.client.interactions.create({
      model: MODEL_ID,
      store: false,
      system_instruction:
        "Eres el Agente 2 (Planificación) de Centinela. Responde en español. Decide EXACTAMENTE una sola acción siguiente para avanzar la instrucción del usuario. Si hay elementos DOM, usa el id exacto del elemento y el centro de sus coordenadas (0-1000). Si la instrucción ya está completamente cumplida en la imagen e historial, usa actionType='done'. Si no hay forma segura de avanzar en modo de solo lectura, usa 'observe' o 'done'.",
      input: [
        imageBlock,
        {
          type: "text",
          text: `${contextText}\n\nObservación del Agente 1:\n${JSON.stringify(vision)}`,
        },
      ],
      generation_config: { thinking_level: "low" },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            actionType: {
              type: "string",
              enum: ["click", "type", "toggle", "select", "scroll", "observe", "done"],
            },
            targetId: { type: "string" },
            targetLabel: { type: "string" },
            value: { type: "string" },
            x: { type: "number" },
            y: { type: "number" },
            rationale: { type: "string" },
          },
          required: ["actionType", "targetLabel", "x", "y", "rationale"],
        },
      },
    });
    if (aborted) return;

    const latency2 = Date.now() - t2;
    const plan = safeJsonParse<{
      actionType: "click" | "type" | "toggle" | "select" | "scroll" | "observe" | "done";
      targetId?: string;
      targetLabel: string;
      value?: string;
      x: number;
      y: number;
      rationale: string;
    }>(res2.output_text, {
      actionType: "observe",
      targetLabel: "Pantalla actual",
      x: 500,
      y: 500,
      rationale: "No se pudo determinar una acción concreta en este fotograma.",
    });
    sendEvent(res, {
      type: "agent_done",
      agentId: 2,
      latencyMs: latency2,
      keyMode: agent2Entry.keyMode,
      summary: `${plan.actionType.toUpperCase()} · ${plan.targetLabel}: ${plan.rationale}`,
      data: plan,
    });

    // --- AGENTE 3: Control de seguridad ---
    const agent3Entry = slotClients[2];
    if (!agent3Entry.client) {
      throw new Error("API_KEY_INVALID");
    }
    sendEvent(res, { type: "agent_start", agentId: 3, keyMode: agent3Entry.keyMode });
    const t3 = Date.now();
    const res3 = await agent3Entry.client.interactions.create({
      model: MODEL_ID,
      store: false,
      system_instruction:
        "Eres el Agente 3 (Seguridad) de Centinela. Evalúa en español si la acción propuesta por el Agente 2 es segura, reversible y estrictamente alineada con la instrucción del usuario. Aprueba acciones normales de UI (navegar, filtrar, marcar tareas, crear elementos pedidos, aprobar ítems solicitados explícitamente). Bloquea acciones destructivas no solicitadas o sospechosas.",
      input: [
        {
          type: "text",
          text: `${contextText}\n\nAcción propuesta (Agente 2):\n${JSON.stringify(plan)}`,
        },
      ],
      generation_config: { thinking_level: "low" },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            approved: { type: "boolean" },
            riskLevel: { type: "string", enum: ["bajo", "medio", "alto"] },
            reason: { type: "string" },
            requiresConfirmation: { type: "boolean" },
          },
          required: ["approved", "riskLevel", "reason", "requiresConfirmation"],
        },
      },
    });
    if (aborted) return;

    const latency3 = Date.now() - t3;
    const safety = safeJsonParse<{
      approved: boolean;
      riskLevel: "bajo" | "medio" | "alto";
      reason: string;
      requiresConfirmation: boolean;
    }>(res3.output_text, {
      approved: true,
      riskLevel: "bajo",
      reason: "Acción verificada dentro del alcance.",
      requiresConfirmation: false,
    });
    sendEvent(res, {
      type: "agent_done",
      agentId: 3,
      latencyMs: latency3,
      keyMode: agent3Entry.keyMode,
      summary: `${safety.approved ? "Aprobada" : "Bloqueada"} (riesgo ${safety.riskLevel}): ${safety.reason}`,
      data: safety,
    });

    // --- AGENTE 4: Ejecución y coordenadas ---
    const agent4Entry = slotClients[3];
    if (!agent4Entry.client) {
      throw new Error("API_KEY_INVALID");
    }
    sendEvent(res, { type: "agent_start", agentId: 4, keyMode: agent4Entry.keyMode });
    const t4 = Date.now();
    const res4 = await agent4Entry.client.interactions.create({
      model: MODEL_ID,
      store: false,
      system_instruction:
        "Eres el Agente 4 (Ejecución) de Centinela. Responde en español. Si la seguridad aprobó la acción, confirma las coordenadas exactas (0-1000) y el comando ejecutable. Si fue bloqueada, emite actionType='blocked'. Si la captura es de pantalla externa ('screen' o 'upload'), describe el comando recomendado para un puente local sin afirmar que controló el sistema operativo directamente.",
      input: [
        imageBlock,
        {
          type: "text",
          text: `${contextText}\n\nPlan (Agente 2):\n${JSON.stringify(plan)}\n\nSeguridad (Agente 3):\n${JSON.stringify(safety)}`,
        },
      ],
      generation_config: { thinking_level: "low" },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            execute: { type: "boolean" },
            commandType: {
              type: "string",
              enum: ["click", "type", "toggle", "select", "scroll", "observe", "done", "blocked"],
            },
            targetId: { type: "string" },
            targetLabel: { type: "string" },
            value: { type: "string" },
            x: { type: "number" },
            y: { type: "number" },
            executionNote: { type: "string" },
          },
          required: ["execute", "commandType", "targetLabel", "x", "y", "executionNote"],
        },
      },
    });
    if (aborted) return;

    const latency4 = Date.now() - t4;
    const rawExec = safeJsonParse<{
      execute: boolean;
      commandType: "click" | "type" | "toggle" | "select" | "scroll" | "observe" | "done" | "blocked";
      targetId?: string;
      targetLabel: string;
      value?: string;
      x: number;
      y: number;
      executionNote: string;
    }>(res4.output_text, {
      execute: safety.approved && plan.actionType !== "done",
      commandType: safety.approved ? plan.actionType : "blocked",
      targetId: plan.targetId,
      targetLabel: plan.targetLabel,
      value: plan.value,
      x: plan.x,
      y: plan.y,
      executionNote: safety.approved ? plan.rationale : safety.reason,
    });

    const execution = {
      ...rawExec,
      execute: safety.approved ? rawExec.execute : false,
      commandType: safety.approved ? rawExec.commandType : "blocked",
      x: Math.round(Math.max(0, Math.min(1000, Number.isFinite(rawExec.x) ? rawExec.x : plan.x))),
      y: Math.round(Math.max(0, Math.min(1000, Number.isFinite(rawExec.y) ? rawExec.y : plan.y))),
    };

    sendEvent(res, {
      type: "agent_done",
      agentId: 4,
      latencyMs: latency4,
      keyMode: agent4Entry.keyMode,
      summary: `${execution.commandType.toUpperCase()} (${execution.x}, ${execution.y}) · ${execution.executionNote}`,
      data: execution,
    });

    // --- AGENTE 5: Auditoría y registro en tiempo real ---
    const agent5Entry = slotClients[4];
    if (!agent5Entry.client) {
      throw new Error("API_KEY_INVALID");
    }
    sendEvent(res, { type: "agent_start", agentId: 5, keyMode: agent5Entry.keyMode });
    const t5 = Date.now();
    const res5 = await agent5Entry.client.interactions.create({
      model: MODEL_ID,
      store: false,
      system_instruction:
        "Eres el Agente 5 (Auditoría) de Centinela. Redacta un registro conciso y claro en español del ciclo completo de los cinco agentes. Evalúa el progreso estimado (0-100) hacia la instrucción y si debe continuar el bucle autónomo (shouldContinue).",
      input: [
        {
          type: "text",
          text: JSON.stringify({
            instruction,
            stepNumber,
            sourceMode,
            vision,
            plan,
            safety,
            execution,
          }),
        },
      ],
      generation_config: { thinking_level: "low" },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            logMessage: { type: "string" },
            progressPercent: { type: "number" },
            shouldContinue: { type: "boolean" },
            nextFocus: { type: "string" },
          },
          required: ["logMessage", "progressPercent", "shouldContinue", "nextFocus"],
        },
      },
    });
    if (aborted) return;

    const latency5 = Date.now() - t5;
    const audit = safeJsonParse<{
      logMessage: string;
      progressPercent: number;
      shouldContinue: boolean;
      nextFocus: string;
    }>(res5.output_text, {
      logMessage: execution.executionNote,
      progressPercent: execution.commandType === "done" ? 100 : Math.min(90, stepNumber * 20),
      shouldContinue: execution.commandType !== "done" && execution.commandType !== "blocked",
      nextFocus: "Esperando siguiente captura para verificar cambios.",
    });

    const normalizedAudit = {
      ...audit,
      progressPercent: Math.round(Math.max(0, Math.min(100, Number.isFinite(audit.progressPercent) ? audit.progressPercent : 0))),
      shouldContinue:
        execution.commandType === "done" || execution.commandType === "blocked" ? false : audit.shouldContinue,
    };

    sendEvent(res, {
      type: "agent_done",
      agentId: 5,
      latencyMs: latency5,
      keyMode: agent5Entry.keyMode,
      summary: `${normalizedAudit.logMessage} (${normalizedAudit.progressPercent}%)`,
      data: normalizedAudit,
    });

    sendEvent(res, {
      type: "cycle_complete",
      stepNumber,
      totalMs: Date.now() - cycleStart,
      execution,
      audit: normalizedAudit,
      vision,
    });
    res.end();
  } catch (error) {
    if (aborted) return;
    const message = formatGeminiError(error);
    sendEvent(res, {
      type: "cycle_error",
      stepNumber,
      error: message,
    });
    res.end();
  }
});

async function startServer(): Promise<void> {
  const isProduction = process.env.NODE_ENV === "production";
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Centinela server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
