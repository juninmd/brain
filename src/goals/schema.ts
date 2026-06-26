export type GoalStatus = "pending" | "in_progress" | "done" | "failed" | "blocked";
export type GoalMode = "work" | "study" | "reflect";

export interface Goal {
  id: string;
  mode: GoalMode;
  title: string;
  description: string;
  status: GoalStatus;
  /** Quantos life-ticks ja trabalharam nessa meta. */
  ticks: number;
  createdAt: string;
  updatedAt: string;
}
