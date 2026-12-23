export type SourceMode = "screen" | "workspace" | "upload";

export type PermissionState = "prompt" | "granted" | "denied" | "unsupported";

export type RunStatus = "idle" | "running" | "halted_escape" | "completed" | "error" | "paused";

export type AgentRunState = "idle" | "working" | "done" | "blocked" | "stopped" | "error";

export type LogLevel = "info" | "action" | "security" | "escape" | "error" | "system";

export interface AgentSlotStatus {
  id: number;
  envVar: string;
  name: string;
  role: string;
  description: string;
  model: string;
  keyMode: "dedicated" | "shared_fallback" | "missing";
  ready: boolean;
}

export interface AgentRuntimeState extends AgentSlotStatus {
  state: AgentRunState;
  lastSummary: string;
  lastLatencyMs: number | null;
  lastData: unknown;
  cyclesCompleted: number;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  epochMs: number;
  step: number;
  agentId: number | null;
  source: string;
  level: LogLevel;
  phase: string;
  actionSummary: string;
  coordinates?: { x: number; y: number } | null;
  latencyMs?: number | null;
  detail: string;
  rawPayload?: unknown;
  frameThumb?: string;
}

export interface DomElementSummary {
  id: string;
  label: string;
  type: "button" | "input" | "checkbox" | "tab" | "select";
  value?: string;
  active?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HistoryEntry {
  step: number;
  actionType: string;
  targetLabel?: string;
  value?: string;
  result: string;
}

export interface ExecutionCommand {
  execute: boolean;
  commandType: "click" | "type" | "toggle" | "select" | "scroll" | "observe" | "done" | "blocked";
  targetId?: string;
  targetLabel: string;
  value?: string;
  x: number;
  y: number;
  executionNote: string;
}

export interface AuditResult {
  logMessage: string;
  progressPercent: number;
  shouldContinue: boolean;
  nextFocus: string;
}

export interface WorkspaceTask {
  id: string;
  title: string;
  owner: string;
  priority: "alta" | "media" | "baja";
  status: "pendiente" | "revisado" | "completado";
  due: string;
}

export interface WorkspaceState {
  filter: "todas" | "pendiente" | "revisado" | "completado";
  priorityOnly: boolean;
  budgetApproved: boolean;
  autoArchive: boolean;
  searchQuery: string;
  draftTitle: string;
  draftPriority: "alta" | "media" | "baja";
  tasks: WorkspaceTask[];
  lastActionNotice: string;
}

export interface CursorOverlayState {
  visible: boolean;
  x: number;
  y: number;
  label: string;
  clicking: boolean;
  mode: "idle" | "moving" | "click" | "blocked" | "halted";
}
