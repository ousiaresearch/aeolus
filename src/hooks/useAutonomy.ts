import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject } from "react";
import type { AgyAcpClient } from "../acp/client.js";
import { isEstopActive } from "../remote/remoteConfig.js";
import type { AppAction, AppState } from "../store/appStore.js";
import {
  buildGoalPrompt,
  pollWaitingGoal,
  saveGoalContract,
  type GoalContract,
  type LoopState,
} from "../store/autonomy.js";
import { WakeLockController } from "../store/composerUtils.js";
import {
  executeStopFanOut,
  getDueSchedules,
  loadSchedules,
  runScheduledAutomation,
  type ScheduledAutomation,
} from "../store/orchestration.js";
import { BackgroundJobRegistry } from "../store/workflows.js";
import type { ToastLevel } from "../ui/ToastHost.js";

export interface UseAutonomyOptions {
  state: AppState;
  dispatch: Dispatch<AppAction>;
  isOffline: boolean;
  clientRef: MutableRefObject<AgyAcpClient | null>;
  ephemeralForkBuffersRef: MutableRefObject<Map<string, string>>;
  onTriggerPromptRef?: MutableRefObject<((prompt: string) => Promise<void>) | null>;
  showToast: (message: string, level?: ToastLevel) => void;
}

export interface AutonomyController {
  bgJobsRef: MutableRefObject<BackgroundJobRegistry>;
  wakeLockRef: MutableRefObject<WakeLockController>;
  loopTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  goalContractRef: MutableRefObject<GoalContract | null>;
  loopStateRef: MutableRefObject<LoopState | null>;
  subagentsRef: MutableRefObject<AppState["subagents"]>;
  schedulesList: ScheduledAutomation[];
  refreshSchedules: () => ScheduledAutomation[];
  handleStopAllFanOut: () => Promise<void>;
  cleanupTimers: () => void;
}

export function useAutonomy({
  state,
  dispatch,
  isOffline,
  clientRef,
  ephemeralForkBuffersRef,
  onTriggerPromptRef,
  showToast,
}: UseAutonomyOptions): AutonomyController {
  const bgJobsRef = useRef<BackgroundJobRegistry>(new BackgroundJobRegistry());
  const wakeLockRef = useRef<WakeLockController>(new WakeLockController());
  const loopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goalContractRef = useRef<GoalContract | null>(state.goalContract);
  goalContractRef.current = state.goalContract;
  const loopStateRef = useRef<LoopState | null>(state.loopState);
  loopStateRef.current = state.loopState;
  const subagentsRef = useRef(state.subagents);
  subagentsRef.current = state.subagents;
  const [schedulesList, setSchedulesList] = useState<ScheduledAutomation[]>([]);

  const refreshSchedules = useCallback(() => {
    const list = loadSchedules();
    setSchedulesList(list);
    return list;
  }, []);

  const cleanupTimers = useCallback(() => {
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    bgJobsRef.current.stopAll();
    wakeLockRef.current.stop();
  }, []);

  const handleStopAllFanOut = useCallback(async () => {
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    const activeSids = [
      ...(state.sessionId ? [state.sessionId] : []),
      ...ephemeralForkBuffersRef.current.keys(),
    ];
    const runningSubIds = subagentsRef.current
      .filter((s) => s.status === "running")
      .map((s) => s.id);
    const report = await executeStopFanOut({
      activeSessionIds: activeSids,
      cancelSession: (sid) => {
        clientRef.current?.cancel(sid);
      },
      runningSubagentIds: runningSubIds,
      markSubagentsCancelled: (ids) => dispatch({ type: "MARK_SUBAGENTS_CANCELLED", ids }),
      stopBgJobs: () => {
        const running = bgJobsRef.current.list().filter((j) => j.status === "running").length;
        bgJobsRef.current.stopAll();
        return running;
      },
      stopLoop: () => {
        if (!loopStateRef.current) return false;
        dispatch({
          type: "SET_LOOP",
          loop: { ...loopStateRef.current, status: "stopped", nextTickAt: null },
        });
        return true;
      },
      stopGoal: () => {
        if (!goalContractRef.current || goalContractRef.current.status === "achieved") return false;
        const aborted: GoalContract = {
          ...goalContractRef.current,
          status: "aborted",
          updatedAt: new Date().toISOString(),
        };
        saveGoalContract(aborted);
        dispatch({ type: "SET_GOAL", goal: aborted });
        return true;
      },
    });
    showToast(
      `Stop fan-out: ${report.cancelledSessions} sess, ${report.killedBgJobs} bg, ${report.cancelledSubagents} subagents`,
      "warning",
    );
  }, [clientRef, dispatch, ephemeralForkBuffersRef, showToast, state.sessionId]);

  useEffect(() => {
    if (isOffline) return;
    const timer = setInterval(() => {
      if (isEstopActive()) return;
      const due = getDueSchedules(loadSchedules());
      for (const job of due) {
        const subId = `sched_${job.id}_${Date.now().toString(36)}`;
        dispatch({
          type: "UPSERT_SUBAGENT",
          subagent: {
            id: subId,
            kind: "schedule",
            label: `${job.name} (${job.cron})`,
            status: "running",
            startedAt: Date.now(),
          },
        });
        void runScheduledAutomation(job).then((res) => {
          dispatch({
            type: "UPSERT_SUBAGENT",
            subagent: {
              id: subId,
              kind: "schedule",
              label: `${job.name} (${job.cron})`,
              status: res.ok ? "completed" : "failed",
              startedAt: Date.now(),
              finishedAt: Date.now(),
              summary: res.job.lastOutputPreview.slice(0, 60),
            },
          });
          setSchedulesList(loadSchedules());
        });
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [dispatch, isOffline]);

  // 5s PID-liveness poller for `/goal --wait-pid <pid>` so waiting goals automatically launch on PID exit
  useEffect(() => {
    if (isOffline || state.goalContract?.status !== "waiting_pid") return;
    const poll = () => {
      const current = goalContractRef.current;
      const res = pollWaitingGoal(current);
      if (res.readyToLaunch && res.nextGoal) {
        saveGoalContract(res.nextGoal);
        dispatch({ type: "SET_GOAL", goal: res.nextGoal });
        showToast(
          `◈ ${res.reason} — launching standing goal (${res.nextGoal.objective.slice(0, 36)})`,
          "success",
        );
        const promptText = buildGoalPrompt(res.nextGoal);
        void onTriggerPromptRef?.current?.(promptText);
      } else if (res.nextGoal && res.nextGoal !== current) {
        saveGoalContract(res.nextGoal);
        dispatch({ type: "SET_GOAL", goal: res.nextGoal });
        showToast(`◈ Waiting goal paused: ${res.reason}`, "warning");
      }
    };
    const timer = setInterval(poll, 5_000);
    return () => clearInterval(timer);
  }, [dispatch, isOffline, onTriggerPromptRef, showToast, state.goalContract?.status]);

  return {
    bgJobsRef,
    wakeLockRef,
    loopTimerRef,
    goalContractRef,
    loopStateRef,
    subagentsRef,
    schedulesList,
    refreshSchedules,
    handleStopAllFanOut,
    cleanupTimers,
  };
}
