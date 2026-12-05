import type { TaskSpec } from "@wag/shared";
import type { State } from "../state.js";
export interface TaskDef extends TaskSpec { verify(st: State): boolean }
