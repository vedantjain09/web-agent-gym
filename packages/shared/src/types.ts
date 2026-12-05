// Shared contract. All packages import from "@wag/shared". Do not change without telling the lead.

export type Ref = string; // stable element handle, e.g. "e123" (from CDP backendNodeId)

export interface AxNode {
  ref: Ref;
  role: string;
  name: string;
  value?: string;
  state: { disabled?: boolean; checked?: boolean | "mixed"; expanded?: boolean; focused?: boolean };
  box?: { x: number; y: number; w: number; h: number };
  frameId?: string;
  children?: Ref[];
}

export interface Observation {
  url: string;
  title: string;
  hash: string; // content hash of nodes, for change detection
  nodes: AxNode[]; // flattened, document order
}

export type Action =
  | { type: "goto"; url: string }
  | { type: "click"; ref: Ref }
  | { type: "type"; ref: Ref; text: string; clear?: boolean; submit?: boolean }
  | { type: "select"; ref: Ref; option: string }
  | { type: "press"; key: string }
  | { type: "scroll"; dy: number }
  | { type: "wait"; ms: number }
  | { type: "done"; claim?: string };

export type ActionErrorCode =
  | "stale_ref"
  | "occluded"
  | "not_interactable"
  | "timeout"
  | "navigation_failed"
  | "unknown";

export interface ActionResult {
  ok: boolean;
  error?: { code: ActionErrorCode; message: string; occluder?: { role: string; name: string } };
  pageChanged: boolean;
}

export interface ExtractField {
  name: string;
  role?: string;
  nameMatches?: string; // regex source
  ref?: Ref;
  as?: "string" | "number" | "boolean";
}
export interface ExtractSchema { fields: ExtractField[]; list?: boolean }

export interface TraceEvent {
  t: number; // ms since session start
  kind: "navigate" | "request" | "response" | "console" | "action" | "observe";
  data: Record<string, unknown>;
}

export interface BrowserSession {
  observe(): Promise<Observation>;
  act(action: Action): Promise<ActionResult>;
  extract(schema: ExtractSchema): Promise<Record<string, unknown> | Record<string, unknown>[]>;
  trace(): TraceEvent[];
  /** Raw CDP escape hatch for advanced use. */
  cdp(method: string, params?: object): Promise<unknown>;
  close(): Promise<void>;
}

export interface PerturbationConfig {
  seed: number;
  classRename?: boolean;
  layoutShuffle?: boolean;
  latencyMs?: number;
  overlay?: boolean;
  labelParaphrase?: boolean;
}

export interface TaskSpec {
  id: string;
  site: "shop" | "forms" | "dashboard" | "portal" | "flaky" | "support";
  instruction: string;
  difficulty: "easy" | "medium" | "hard";
  maxSteps: number;
  startPath: string;
}

export interface Env {
  baseUrl: string;
  tasks: TaskSpec[];
  reset(seed: number, perturbation?: PerturbationConfig): Promise<void>;
  /** Ground-truth check against SERVER state, never the page or the agent's claim. */
  verify(taskId: string): Promise<boolean>;
  close(): Promise<void>;
}

export interface AgentContext {
  task: TaskSpec;
  session: BrowserSession;
  step: number;
  history: { action: Action; result: ActionResult }[];
}

export interface Agent {
  name: string;
  /** Called once per step; return the next action. Return {type:"done"} to stop. */
  next(ctx: AgentContext): Promise<{ action: Action; tokens?: { in: number; out: number } }>;
}

export interface TrialKey {
  taskId: string;
  agent: string;
  severity: number; // 0..4, number of stacked perturbation knobs
  seed: number;
}

export interface TrialResult extends TrialKey {
  success: boolean;
  steps: number;
  wallMs: number;
  claimedDone: boolean;
  error?: string;
  tokens?: { in: number; out: number };
}
