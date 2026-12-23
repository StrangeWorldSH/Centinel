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
const COOLDOWN_MS = 45_000;

type KeyMode = "dedicated" | "shared_fallback" | "missing";
type KeyHealth = "ready" | "active" | "cooldown" | "invalid" | "missing";

interface KeySlotRuntime {
  id: number;
  envVar: string;
  label: string;
  keyMode: KeyMode;
  health: KeyHealth;
  totalCalls: number;
  successCount: number;
  failureCount: number;
  lastError: string | null;
  lastLatencyMs: number | null;
  cooldownUntil: number | null;
  lastUsedAt: number | null;
}

const slotStates: KeySlotRuntime[] = [1, 2, 3, 4, 5].map((id) => ({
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
}));

let activeSlotIndex = 0; // 0-based index (0 = Clave 1)
let totalRotations = 0;

function resolveRawKey(slotId: number): { apiKey: string; keyMode: KeyMode } {
  const dedicated = process.env[`GEMINI_API_KEY_${slotId}`]?.trim();
  if (dedicated) {
    return { apiKey: dedicated, keyMode: "dedicated" };
  }
  const shared = process.env.GEMINI_API_KEY?.trim();
  if (shared) {
    return { apiKey: shared, keyMode: "shared_fallback" };
  }
  return { apiKey: "", keyMode: "missing" };
}

function refreshSlotAvailability(): void {
  const now = Date.now();
  for (const slot of slotStates) {
    const resolved = resolveRawKey(slot.id);
    slot.keyMode = resolved.keyMode;
    if (resolved.keyMode === "missing") {
      slot.health = "missing";
      slot.cooldownUntil = null;
      continue;
    }
    if (slot.health === "cooldown" && slot.cooldownUntil && now >= slot.cooldownUntil) {
      slot.health = "ready";
      slot.cooldownUntil = null;
    } else if (slot.health === "missing") {
      slot.health = "ready";
    }
  }
}

function getPublicPoolSnapshot() {
  refreshSlotAvailability();
  const activeSlot = slotStates[activeSlotIndex];
  return {
    model: MODEL_ID,
    activeKeyId: activeSlot ? activeSlot.id : 1,
    totalRotations,
    configuredCount: slotStates.filter((s) => s.keyMode !== "missing").length,
    dedicatedCount: slotStates.filter((s) => s.keyMode === "dedicated").length,
    slots: slotStates.map((s) => ({
      id: s.id,
      envVar: s.envVar,
      label: s.label,
      keyMode: s.keyMode,
      health: s.id === activeSlot?.id && s.keyMode !== "missing" && s.health !== "cooldown" && s.health !== "invalid"
        ? "active"
        : s.health,
      totalCalls: s.totalCalls,
      successCount: s.successCount,
      failureCount: s.failureCount,
      lastError: s.lastError,
      lastLatencyMs: s.lastLatencyMs,
      cooldownUntil: s.cooldownUntil,
      lastUsedAt: s.lastUsedAt,
    })),
  };
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function classifyGeminiError(error: unknown): {
  message: string;
  permanent: boolean;
  reasonCode: string;
} {
  const rawMessage = error instanceof Error ? error.message : String(error ?? "Error desconocido");
  if (rawMessage.includes("RESOURCE_EXHAUSTED") || rawMessage.includes("429")) {
    return {
      message: "Cuota o límite por minuto alcanzado (429).",
      permanent: false,
      reasonCode: "429_QUOTA",
    };
  }
  if (rawMessage.includes("API_KEY_INVALID") || rawMessage.includes("API key not valid")) {
    return {
      message: "Clave API no válida.",
      permanent: true,
      reasonCode: "INVALID_KEY",
    };
  }
  if (rawMessage.includes("PERMISSION_DENIED") || rawMessage.includes("403")) {
    return {
      message: "Permiso denegado (403).",
      permanent: true,
      reasonCode: "403_DENIED",
    };
  }
  if (rawMessage.includes("NOT_FOUND") || rawMessage.includes("404")) {
    return {
      message: "Modelo gemini-helium no encontrado en este endpoint (404).",
      permanent: false,
      reasonCode: "404_NOT_FOUND",
    };
  }
  if (rawMessage.includes("503") || rawMessage.includes("UNAVAILABLE") || rawMessage.includes("500")) {
    return {
      message: "Servicio de Gemini temporalmente no disponible.",
      permanent: false,
      reasonCode: "5XX_TEMP",
    };
  }
  return {
    message: "Fallo al consultar Gemini API.",
    permanent: false,
    reasonCode: "UPSTREAM_ERROR",
  };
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

function buildAttemptOrder(): number[] {
  refreshSlotAvailability();
  const order: number[] = [];
  for (let offset = 0; offset < slotStates.length; offset++) {
    const idx = (activeSlotIndex + offset) % slotStates.length;
    const slot = slotStates[idx];
    if (slot.keyMode === "missing") continue;
    if (slot.health === "invalid" || slot.health === "cooldown") continue;
    order.push(idx);
  }
  // If every configured slot is on cooldown (none invalid), still allow trying once in rotation order
  if (order.length === 0) {
    for (let offset = 0; offset < slotStates.length; offset++) {
      const idx = (activeSlotIndex + offset) % slotStates.length;
      const slot = slotStates[idx];
      if (slot.keyMode !== "missing" && slot.health !== "invalid") {
        order.push(idx);
      }
    }
  }
  return order;
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "10mb" }));

app.get("/api/keys/status", (_req: Request, res: Response) => {
  res.json(getPublicPoolSnapshot());
});

app.post("/api/keys/rotate", (_req: Request, res: Response) => {
  refreshSlotAvailability();
  const previousId = slotStates[activeSlotIndex]?.id ?? 1;
  for (let offset = 1; offset <= slotStates.length; offset++) {
    const candidateIdx = (activeSlotIndex + offset) % slotStates.length;
    if (slotStates[candidateIdx].keyMode !== "missing") {
      activeSlotIndex = candidateIdx;
      break;
    }
  }
  const nextId = slotStates[activeSlotIndex]?.id ?? 1;
  if (nextId !== previousId) {
    totalRotations += 1;
  }
  res.json({
    previousKeyId: previousId,
    nextKeyId: nextId,
    pool: getPublicPoolSnapshot(),
  });
});

app.post("/api/keys/reset", (_req: Request, res: Response) => {
  for (const slot of slotStates) {
    slot.health = resolveRawKey(slot.id).keyMode === "missing" ? "missing" : "ready";
    slot.cooldownUntil = null;
    slot.lastError = null;
  }
  activeSlotIndex = 0;
  res.json(getPublicPoolSnapshot());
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
    res.status(400).json({ error: "Debes escribir una instrucción antes de iniciar." });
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

  const attemptOrder = buildAttemptOrder();
  if (attemptOrder.length === 0) {
    res.status(503).json({
      error: "No hay claves de Gemini disponibles. Configura GEMINI_API_KEY_1..5 o GEMINI_API_KEY en Settings > Secrets.",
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

  let lastErrorMessage = "Ninguna clave disponible respondió correctamente.";
  const errorsTried: Array<{ keyId: number; reason: string }> = [];

  for (let i = 0; i < attemptOrder.length; i++) {
    if (aborted) return;

    const slotIdx = attemptOrder[i];
    const slot = slotStates[slotIdx];
    const resolved = resolveRawKey(slot.id);
    if (!resolved.apiKey) continue;

    // Make this slot the active pointer
    activeSlotIndex = slotIdx;
    slot.totalCalls += 1;
    slot.lastUsedAt = Date.now();

    sendEvent(res, {
      type: "attempt_start",
      keyId: slot.id,
      envVar: slot.envVar,
      keyMode: resolved.keyMode,
      attemptNumber: i + 1,
      totalCandidates: attemptOrder.length,
      pool: getPublicPoolSnapshot(),
    });

    const t0 = Date.now();
    try {
      const ai = createGeminiClient(resolved.apiKey);
      const interaction = await ai.interactions.create({
        model: MODEL_ID,
        store: false,
        system_instruction: [
          "Eres el único motor autónomo de Centinela. En UNA SOLA llamada debes hacer todo en español:",
          "1) Observar la captura de pantalla actual (sceneSummary).",
          "2) Verificar seguridad y alineación con la instrucción del usuario (approved, riskLevel, safetyReason).",
          "3) Decidir EXACTAMENTE una acción atómica siguiente con su targetId exacto (si existe en el mapa DOM) y coordenadas normalizadas 0-1000 (x, y).",
          "   Tipos válidos: 'click', 'type', 'toggle', 'select', 'scroll', 'observe', 'done'.",
          "   Si la instrucción ya se cumplió por completo según la captura e historial, usa actionType='done', progressPercent=100, shouldContinue=false.",
          "   Si el usuario pide crear una tarea con título, primero escribe el título en 'input-new-task-title' (actionType='type', value='...') o pulsa 'btn-add-task' si ya está escrito.",
          "4) Escribir un resumen claro del registro en tiempo real (logMessage) y estimar el avance (progressPercent 0-100).",
          "   Si seguridad bloquea la acción (approved=false), usa shouldContinue=false.",
        ].join("\n"),
        input: [imageBlock, { type: "text", text: contextText }],
        generation_config: { thinking_level: "low" },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              sceneSummary: { type: "string" },
              approved: { type: "boolean" },
              riskLevel: { type: "string", enum: ["bajo", "medio", "alto"] },
              safetyReason: { type: "string" },
              actionType: {
                type: "string",
                enum: ["click", "type", "toggle", "select", "scroll", "observe", "done"],
              },
              targetId: { type: "string" },
              targetLabel: { type: "string" },
              value: { type: "string" },
              x: { type: "number" },
              y: { type: "number" },
              executionNote: { type: "string" },
              logMessage: { type: "string" },
              progressPercent: { type: "number" },
              shouldContinue: { type: "boolean" },
            },
            required: [
              "sceneSummary",
              "approved",
              "riskLevel",
              "safetyReason",
              "actionType",
              "targetLabel",
              "x",
              "y",
              "executionNote",
              "logMessage",
              "progressPercent",
              "shouldContinue",
            ],
          },
        },
      });

      if (aborted) return;

      const latencyMs = Date.now() - t0;
      const parsed = safeJsonParse<{
        sceneSummary: string;
        approved: boolean;
        riskLevel: "bajo" | "medio" | "alto";
        safetyReason: string;
        actionType: "click" | "type" | "toggle" | "select" | "scroll" | "observe" | "done";
        targetId?: string;
        targetLabel: string;
        value?: string;
        x: number;
        y: number;
        executionNote: string;
        logMessage: string;
        progressPercent: number;
        shouldContinue: boolean;
      }>(interaction.output_text, {
        sceneSummary: "Fotograma analizado correctamente.",
        approved: true,
        riskLevel: "bajo",
        safetyReason: "Acción dentro del alcance solicitado.",
        actionType: "observe",
        targetLabel: "Pantalla actual",
        x: 500,
        y: 500,
        executionNote: "No se determinó una acción ejecutable en este fotograma.",
        logMessage: "Ciclo procesado sin cambios.",
        progressPercent: Math.min(90, stepNumber * 20),
        shouldContinue: false,
      });

      slot.successCount += 1;
      slot.health = "active";
      slot.lastError = null;
      slot.lastLatencyMs = latencyMs;
      slot.cooldownUntil = null;

      const clampedX = Math.round(Math.max(0, Math.min(1000, Number.isFinite(parsed.x) ? parsed.x : 500)));
      const clampedY = Math.round(Math.max(0, Math.min(1000, Number.isFinite(parsed.y) ? parsed.y : 500)));
      const progress = Math.round(
        Math.max(0, Math.min(100, Number.isFinite(parsed.progressPercent) ? parsed.progressPercent : 0))
      );

      const execution = {
        execute: parsed.approved && parsed.actionType !== "done",
        commandType: parsed.approved ? parsed.actionType : "blocked",
        targetId: parsed.targetId,
        targetLabel: parsed.targetLabel,
        value: parsed.value,
        x: clampedX,
        y: clampedY,
        executionNote: parsed.approved ? parsed.executionNote : parsed.safetyReason,
      };

      const audit = {
        logMessage: parsed.logMessage,
        progressPercent: execution.commandType === "done" ? 100 : progress,
        shouldContinue:
          execution.commandType === "done" || execution.commandType === "blocked" ? false : parsed.shouldContinue,
        nextFocus: parsed.sceneSummary,
      };

      sendEvent(res, {
        type: "cycle_complete",
        stepNumber,
        keyId: slot.id,
        envVar: slot.envVar,
        keyMode: resolved.keyMode,
        latencyMs,
        rotatedFrom: errorsTried.length > 0 ? errorsTried[errorsTried.length - 1].keyId : null,
        sceneSummary: parsed.sceneSummary,
        safety: {
          approved: parsed.approved,
          riskLevel: parsed.riskLevel,
          reason: parsed.safetyReason,
        },
        execution,
        audit,
        pool: getPublicPoolSnapshot(),
      });
      res.end();
      return;
    } catch (error) {
      if (aborted) return;

      const latencyMs = Date.now() - t0;
      const classified = classifyGeminiError(error);
      slot.failureCount += 1;
      slot.lastError = classified.message;
      slot.lastLatencyMs = latencyMs;
      if (classified.permanent) {
        slot.health = "invalid";
        slot.cooldownUntil = null;
      } else {
        slot.health = "cooldown";
        slot.cooldownUntil = Date.now() + COOLDOWN_MS;
      }

      lastErrorMessage = classified.message;
      errorsTried.push({ keyId: slot.id, reason: classified.message });

      const nextIdx = i + 1 < attemptOrder.length ? attemptOrder[i + 1] : null;
      const nextSlot = nextIdx !== null ? slotStates[nextIdx] : null;

      if (nextSlot) {
        totalRotations += 1;
        activeSlotIndex = nextIdx!;
      }

      sendEvent(res, {
        type: "key_rotated",
        failedKeyId: slot.id,
        failedEnvVar: slot.envVar,
        reason: classified.message,
        reasonCode: classified.reasonCode,
        permanent: classified.permanent,
        nextKeyId: nextSlot ? nextSlot.id : null,
        nextEnvVar: nextSlot ? nextSlot.envVar : null,
        latencyMs,
        pool: getPublicPoolSnapshot(),
      });
    }
  }

  if (aborted) return;
  sendEvent(res, {
    type: "cycle_error",
    stepNumber,
    error: `Todas las claves disponibles fallaron en la rotación. Último error: ${lastErrorMessage}`,
    errorsTried,
    pool: getPublicPoolSnapshot(),
  });
  res.end();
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
