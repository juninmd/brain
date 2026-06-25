import { describe, it, expect } from "vitest";
import { parsePodHealth } from "../src/tools/cluster.ts";

function pod(ns: string, name: string, phase: string, statuses: unknown[], specContainers = 1) {
  return { metadata: { namespace: ns, name }, status: { phase, containerStatuses: statuses }, spec: { containers: Array(specContainers).fill({}) } };
}

describe("parsePodHealth", () => {
  it("marca pod Running pronto como saudavel", () => {
    const json = { items: [pod("default", "ok", "Running", [{ name: "c", ready: true, restartCount: 0, state: { running: {} } }])] };
    const [h] = parsePodHealth(json);
    expect(h!.healthy).toBe(true);
    expect(h!.ready).toBe("1/1");
    expect(h!.reason).toBe("");
  });

  it("detecta CrashLoopBackOff", () => {
    const json = { items: [pod("app", "bad", "Running", [{ name: "c", ready: false, restartCount: 7, state: { waiting: { reason: "CrashLoopBackOff" } } }])] };
    const [h] = parsePodHealth(json);
    expect(h!.healthy).toBe(false);
    expect(h!.reason).toBe("CrashLoopBackOff");
    expect(h!.restarts).toBe(7);
  });

  it("detecta exit code != 0", () => {
    const json = { items: [pod("app", "term", "Running", [{ name: "c", ready: false, restartCount: 1, state: { terminated: { exitCode: 137 } } }])] };
    const [h] = parsePodHealth(json);
    expect(h!.healthy).toBe(false);
    expect(h!.reason).toBe("Exit 137");
  });

  it("Pending vira nao saudavel com motivo Pending", () => {
    const json = { items: [pod("app", "pend", "Pending", [])] };
    const [h] = parsePodHealth(json);
    expect(h!.healthy).toBe(false);
    expect(h!.reason).toBe("Pending");
  });

  it("pod nao-pronto sem motivo explicito e nao saudavel", () => {
    const json = { items: [pod("app", "half", "Running", [{ name: "c", ready: false, restartCount: 0, state: { running: {} } }], 1)] };
    const [h] = parsePodHealth(json);
    expect(h!.ready).toBe("0/1");
    expect(h!.healthy).toBe(false);
  });

  it("lida com json vazio", () => {
    expect(parsePodHealth({})).toEqual([]);
    expect(parsePodHealth({ items: [] })).toEqual([]);
  });
});
