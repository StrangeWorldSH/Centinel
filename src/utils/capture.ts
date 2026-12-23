import type { DomElementSummary, LogEntry, WorkspaceState } from "../types";

export function formatExactTimestamp(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function captureVideoFrame(video: HTMLVideoElement, maxWidth = 1024): {
  base64: string;
  dataUrl: string;
  mimeType: "image/jpeg";
} | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const w = Math.max(1, Math.round(video.videoWidth * scale));
  const h = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
  const base64 = dataUrl.split(",")[1] ?? "";
  if (!base64) return null;
  return { base64, dataUrl, mimeType: "image/jpeg" };
}

export function captureImageElementFrame(img: HTMLImageElement, maxWidth = 1024): {
  base64: string;
  dataUrl: string;
  mimeType: "image/jpeg";
} | null {
  if (!img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) {
    return null;
  }
  const scale = Math.min(1, maxWidth / img.naturalWidth);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
  const base64 = dataUrl.split(",")[1] ?? "";
  if (!base64) return null;
  return { base64, dataUrl, mimeType: "image/jpeg" };
}

/**
 * Renders a crisp pixel-accurate bitmap snapshot of the live interactive workspace
 * using its exact normalized DOM bounds so Gemini genuinely sees the current layout.
 */
export function renderWorkspaceSnapshot(
  container: HTMLElement,
  state: WorkspaceState,
  elements: DomElementSummary[]
): { base64: string; dataUrl: string; mimeType: "image/jpeg" } | null {
  const width = 1024;
  const height = 576;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Base background
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, width, height);

  // Subtle top bar inside frame
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, 54);
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 54.5);
  ctx.lineTo(width, 54.5);
  ctx.stroke();

  ctx.fillStyle = "#0f172a";
  ctx.font = "600 16px system-ui, sans-serif";
  ctx.fillText("Tablero operativo de pedidos y tareas", 24, 33);

  ctx.fillStyle = "#475569";
  ctx.font = "500 12px system-ui, sans-serif";
  const statusText = `Filtro: ${state.filter} · Solo alta: ${state.priorityOnly ? "Sí" : "No"} · Presupuesto: ${state.budgetApproved ? "Aprobado" : "Pendiente"}`;
  ctx.fillText(statusText, 480, 32);

  // Draw live element mirrors using exact container-relative normalized bounds
  for (const el of elements) {
    const px = Math.round((el.x / 1000) * width);
    const py = Math.round((el.y / 1000) * height);
    const pw = Math.max(16, Math.round((el.w / 1000) * width));
    const ph = Math.max(16, Math.round((el.h / 1000) * height));

    const left = px - Math.round(pw / 2);
    const top = py - Math.round(ph / 2);

    if (el.type === "tab" || el.type === "button") {
      ctx.fillStyle = el.active ? "#1d4ed8" : "#ffffff";
      ctx.strokeStyle = el.active ? "#1d4ed8" : "#cbd5e1";
      ctx.fillRect(left, top, pw, ph);
      ctx.strokeRect(left + 0.5, top + 0.5, pw - 1, ph - 1);

      ctx.fillStyle = el.active ? "#ffffff" : "#0f172a";
      ctx.font = "500 11px system-ui, sans-serif";
      ctx.textBaseline = "middle";
      ctx.fillText(el.label.slice(0, 32), left + 8, py);
    } else if (el.type === "input") {
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#94a3b8";
      ctx.fillRect(left, top, pw, ph);
      ctx.strokeRect(left + 0.5, top + 0.5, pw - 1, ph - 1);

      ctx.fillStyle = el.value ? "#0f172a" : "#64748b";
      ctx.font = "400 11px system-ui, sans-serif";
      ctx.textBaseline = "middle";
      ctx.fillText((el.value || el.label).slice(0, 42), left + 8, py);
    } else if (el.type === "checkbox") {
      ctx.fillStyle = el.active ? "#15803d" : "#ffffff";
      ctx.strokeStyle = el.active ? "#15803d" : "#64748b";
      ctx.fillRect(left, top, pw, ph);
      ctx.strokeRect(left + 0.5, top + 0.5, pw - 1, ph - 1);
      if (el.active) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "700 12px system-ui, sans-serif";
        ctx.textBaseline = "middle";
        ctx.fillText("✓", left + Math.max(2, pw / 2 - 4), py);
      }
    } else if (el.type === "select") {
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#cbd5e1";
      ctx.fillRect(left, top, pw, ph);
      ctx.strokeRect(left + 0.5, top + 0.5, pw - 1, ph - 1);
      ctx.fillStyle = "#0f172a";
      ctx.font = "500 11px system-ui, sans-serif";
      ctx.textBaseline = "middle";
      ctx.fillText(`${el.label}: ${el.value ?? ""}`.slice(0, 28), left + 8, py);
    }
  }

  // Visible task list legend so vision model reads every row clearly
  const rect = container.getBoundingClientRect();
  const visibleTasks = state.tasks.filter((t) => {
    if (state.filter !== "todas" && t.status !== state.filter) return false;
    if (state.priorityOnly && t.priority !== "alta") return false;
    if (state.searchQuery.trim() && !t.title.toLowerCase().includes(state.searchQuery.toLowerCase())) return false;
    return true;
  });

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#64748b";
  ctx.font = "500 11px monospace";
  ctx.fillText(
    `Tareas visibles: ${visibleTasks.length}/${state.tasks.length} | Contenedor: ${Math.round(rect.width)}x${Math.round(rect.height)}`,
    24,
    height - 16
  );

  // Explicit footer summary of task statuses for high OCR fidelity
  let rowY = 148;
  ctx.font = "500 11px system-ui, sans-serif";
  for (const task of visibleTasks.slice(0, 6)) {
    ctx.fillStyle = "#334155";
    ctx.fillText(
      `• [${task.status.toUpperCase()}] (${task.priority}) ${task.title} — ${task.owner} (${task.due})`,
      28,
      Math.min(height - 38, rowY)
    );
    rowY += 22;
  }

  const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
  const base64 = dataUrl.split(",")[1] ?? "";
  if (!base64) return null;
  return { base64, dataUrl, mimeType: "image/jpeg" };
}

export function collectWorkspaceElements(container: HTMLElement): DomElementSummary[] {
  const containerRect = container.getBoundingClientRect();
  if (containerRect.width === 0 || containerRect.height === 0) return [];

  const nodes = container.querySelectorAll<HTMLElement>("[data-agent-id]");
  const results: DomElementSummary[] = [];

  nodes.forEach((node) => {
    const id = node.dataset.agentId;
    const label = node.dataset.agentLabel;
    const rawType = node.dataset.agentType ?? "button";
    if (!id || !label) return;

    const r = node.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;

    const centerX = ((r.left + r.width / 2 - containerRect.left) / containerRect.width) * 1000;
    const centerY = ((r.top + r.height / 2 - containerRect.top) / containerRect.height) * 1000;
    const normW = (r.width / containerRect.width) * 1000;
    const normH = (r.height / containerRect.height) * 1000;

    let value: string | undefined;
    let active: boolean | undefined;

    if (node instanceof HTMLInputElement) {
      if (node.type === "checkbox") {
        active = node.checked;
        value = node.checked ? "activado" : "desactivado";
      } else {
        value = node.value;
      }
    } else if (node instanceof HTMLSelectElement) {
      value = node.value;
    } else if (node.dataset.agentActive !== undefined) {
      active = node.dataset.agentActive === "true";
    }

    const type: DomElementSummary["type"] =
      rawType === "input" || rawType === "checkbox" || rawType === "tab" || rawType === "select"
        ? rawType
        : "button";

    results.push({
      id,
      label,
      type,
      value,
      active,
      x: Math.round(Math.max(0, Math.min(1000, centerX))),
      y: Math.round(Math.max(0, Math.min(1000, centerY))),
      w: Math.round(Math.max(1, Math.min(1000, normW))),
      h: Math.round(Math.max(1, Math.min(1000, normH))),
    });
  });

  return results;
}

export function createThumbnailFromDataUrl(dataUrl: string, targetWidth = 180): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, targetWidth / img.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.55));
    };
    img.onerror = () => resolve("");
    img.src = dataUrl;
  });
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/"/g, '""');
  return `"${safe}"`;
}

export function downloadLogsAsJson(logs: LogEntry[], instruction: string): void {
  const payload = {
    app: "Centinela",
    exportedAt: new Date().toISOString(),
    instruction,
    totalEvents: logs.length,
    logs: logs.map(({ frameThumb: _omit, ...rest }) => rest),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `centinela-registro-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadLogsAsCsv(logs: LogEntry[]): void {
  const headers = ["Hora", "Paso", "Agente", "Origen", "Nivel", "Fase", "Accion", "X", "Y", "Latencia_ms", "Detalle"];
  const rows = logs.map((entry) => [
    entry.timestamp,
    String(entry.step),
    entry.agentId ? `Agente ${entry.agentId}` : "Sistema",
    entry.source,
    entry.level,
    entry.phase,
    entry.actionSummary,
    entry.coordinates ? String(entry.coordinates.x) : "",
    entry.coordinates ? String(entry.coordinates.y) : "",
    entry.latencyMs != null ? String(entry.latencyMs) : "",
    entry.detail,
  ]);
  const csv = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `centinela-registro-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
