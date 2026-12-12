import { test } from "node:test";
import assert from "node:assert/strict";
import { RailwayClient, RailwayError } from "./railway";

type Call = { url: string; auth: string | null; query: string; variables: Record<string, unknown> };

function client(answers: (c: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body));
    const call = { url: String(url), auth: new Headers(init?.headers).get("authorization"), query: sent.query, variables: sent.variables };
    calls.push(call);
    const a = answers(call);
    return new Response(typeof a.body === "string" ? a.body : JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as typeof fetch;
  return { railway: new RailwayClient("token-de-prueba", "ws_1", fetcher), calls };
}

test("manda el token como Bearer a la API de Railway y crea el proyecto privado en el espacio de trabajo", async () => {
  const { railway, calls } = client(() => ({ body: { data: { projectCreate: { id: "p1", environments: { edges: [{ node: { id: "e1", name: "production" } }] } } } } }));
  assert.deepEqual(await railway.createProject("payroll-x", "desc"), { id: "p1", environmentId: "e1" });
  assert.equal(calls[0].url, "https://backboard.railway.com/graphql/v2");
  assert.equal(calls[0].auth, "Bearer token-de-prueba");
  assert.deepEqual(calls[0].variables.input, { name: "payroll-x", description: "desc", workspaceId: "ws_1", defaultEnvironmentName: "production", isPublic: false, prDeploys: false });
});

test("busca el proyecto por nombre en todas las páginas y saltea los borrados", async () => {
  const page = (names: [string, string | null][], next: string | null) => ({
    body: {
      data: {
        projects: {
          edges: names.map(([name, deletedAt], i) => ({ node: { id: `${name}-${i}`, name, deletedAt, environments: { edges: [{ node: { id: "env", name: "production" } }] } } })),
          pageInfo: { hasNextPage: !!next, endCursor: next },
        },
      },
    },
  });
  const { railway, calls } = client((c) => (c.variables.after ? page([["otro", null], ["buscado", null]], null) : page([["buscado", "2026-01-01"], ["uno", null]], "c1")));
  assert.deepEqual(await railway.findProject("buscado"), { id: "buscado-1", environmentId: "env" });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].variables.after, "c1");
  assert.equal(await railway.findProject("no-existe"), null);
});

test("las variables nunca disparan una publicación", async () => {
  const { railway, calls } = client(() => ({ body: { data: { variableCollectionUpsert: true } } }));
  await railway.setVariables("p", "e", null, { A: "1" });
  await railway.setVariables("p", "e", "s", { B: "2" });
  assert.deepEqual(calls[0].variables.input, { projectId: "p", environmentId: "e", variables: { A: "1" }, skipDeploys: true });
  assert.deepEqual(calls[1].variables.input, { projectId: "p", environmentId: "e", serviceId: "s", variables: { B: "2" }, skipDeploys: true });
});

test("distingue token rechazado, error pasajero y error de Railway", async () => {
  const code = async (a: { status?: number; body: unknown }) => {
    try {
      await client(() => a).railway.listServices("p");
      return "ok";
    } catch (e) {
      assert.ok(e instanceof RailwayError);
      return `${e.code}${e.transient ? ":reintentable" : ""}`;
    }
  };
  assert.equal(await code({ status: 401, body: {} }), "unauthorized");
  assert.equal(await code({ body: { errors: [{ message: "Not Authorized" }] } }), "unauthorized");
  assert.equal(await code({ status: 503, body: "upstream" }), "network:reintentable");
  assert.equal(await code({ status: 429, body: {} }), "network:reintentable");
  assert.equal(await code({ body: { errors: [{ message: "Project not found" }] } }), "graphql");
  assert.equal(await code({ body: { data: { project: { services: { edges: [] } } } } }), "ok");
});
