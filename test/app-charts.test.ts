import { describe, it, expect } from "vitest";
import { auditManifest, auditManifestDoc, formatFindings } from "../src/tools/app-charts.ts";

const BAD = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 1
  template:
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/api:latest
`;

const GOOD = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 3
  template:
    spec:
      securityContext:
        runAsNonRoot: true
      containers:
        - name: api
          image: ghcr.io/acme/api:1.4.2
          resources:
            requests:
              cpu: 100m
            limits:
              cpu: 500m
          livenessProbe:
            httpGet: { path: /health, port: 8080 }
          readinessProbe:
            httpGet: { path: /ready, port: 8080 }
`;

describe("auditManifest — linter heuristico de manifests", () => {
  it("flagueia manifest problematico", () => {
    const f = auditManifest(BAD, "api.yaml");
    const rules = f.map((x) => x.rule);
    expect(rules).toContain("image-latest");
    expect(rules).toContain("no-resources");
    expect(rules).toContain("no-liveness");
    expect(rules).toContain("no-readiness");
    expect(rules).toContain("no-nonroot");
    expect(rules).toContain("single-replica");
    expect(f.every((x) => x.kind === "Deployment")).toBe(true);
  });

  it("nao flagueia manifest bem configurado", () => {
    const f = auditManifest(GOOD, "api.yaml");
    expect(f).toEqual([]);
  });

  it("flagueia imagem sem tag", () => {
    const doc = `kind: Deployment\nspec:\n  replicas: 2\n  template:\n    spec:\n      securityContext:\n        runAsNonRoot: true\n      containers:\n        - image: nginx\n          resources:\n            requests: {cpu: 1}\n            limits: {cpu: 1}\n          livenessProbe: {}\n          readinessProbe: {}`;
    const rules = auditManifestDoc(doc, "x.yaml").map((x) => x.rule);
    expect(rules).toContain("image-no-tag");
  });

  it("ignora recursos que nao sao workloads", () => {
    expect(auditManifest("kind: Service\nmetadata:\n  name: s", "svc.yaml")).toEqual([]);
    expect(auditManifest("kind: ConfigMap", "cm.yaml")).toEqual([]);
  });

  it("aceita imagem fixada por digest", () => {
    const doc = `kind: Deployment\nspec:\n  replicas: 2\n  template:\n    spec:\n      securityContext:\n        runAsNonRoot: true\n      containers:\n        - image: nginx@sha256:abc\n          resources:\n            requests: {cpu: 1}\n            limits: {cpu: 1}\n          livenessProbe: {}\n          readinessProbe: {}`;
    const rules = auditManifestDoc(doc, "x.yaml").map((x) => x.rule);
    expect(rules).not.toContain("image-no-tag");
    expect(rules).not.toContain("image-latest");
  });

  it("audita multiplos documentos separados por ---", () => {
    const multi = `${BAD}\n---\nkind: Service\nmetadata:\n  name: s`;
    const f = auditManifest(multi, "multi.yaml");
    expect(f.length).toBeGreaterThan(0);
    expect(f.every((x) => x.kind === "Deployment")).toBe(true);
  });
});

describe("formatFindings", () => {
  it("mensagem limpa quando nao ha achados", () => {
    expect(formatFindings([], "repo/.")).toContain("nenhum problema");
  });
  it("agrupa por arquivo e conta warnings", () => {
    const f = auditManifest(BAD, "api.yaml");
    const txt = formatFindings(f, "acme/app-charts/.");
    expect(txt).toContain("api.yaml");
    expect(txt).toContain("app-charts");
    expect(txt).toMatch(/\d+ achados/);
  });
});
