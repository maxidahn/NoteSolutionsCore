// Cliente de la API pública de Railway (GraphQL). HQ la usa para crear y destruir la instalación
// propia de cada cliente. El token vive solo en la variable de entorno RAILWAY_API_TOKEN.
// Cada operación está escrita contra el esquema público; `OPERACIONES` se exporta para validarlas.
import { readEnv } from "./env";

const ENDPOINT = "https://backboard.railway.com/graphql/v2";
/** Solo para pruebas locales: otra dirección para la API (variable RAILWAY_API_URL). */
const endpoint = () => readEnv("RAILWAY_API_URL") ?? ENDPOINT;

export class RailwayError extends Error {
  constructor(
    public code: "not_configured" | "network" | "unauthorized" | "graphql",
    message: string,
  ) {
    super(message);
    this.name = "RailwayError";
  }
  /** Vale la pena reintentar sola (corte de red o error pasajero de Railway). */
  get transient(): boolean {
    return this.code === "network";
  }
}

export type DeployStatus =
  | "BUILDING"
  | "CRASHED"
  | "DEPLOYING"
  | "FAILED"
  | "INITIALIZING"
  | "NEEDS_APPROVAL"
  | "QUEUED"
  | "REMOVED"
  | "REMOVING"
  | "SKIPPED"
  | "SLEEPING"
  | "SUCCESS"
  | "WAITING";

export type ServiceConfig = {
  dockerfilePath?: string;
  watchPatterns?: string[];
  healthcheckPath?: string;
  healthcheckTimeout?: number;
  preDeployCommand?: string[];
  restartPolicyType?: "ALWAYS" | "NEVER" | "ON_FAILURE";
};

/** Lo que el alta necesita de Railway. Las pruebas usan una versión en memoria. */
export interface Railway {
  findProject(name: string): Promise<{ id: string; environmentId: string | null } | null>;
  createProject(name: string, description: string): Promise<{ id: string; environmentId: string | null }>;
  listServices(projectId: string): Promise<{ id: string; name: string }[]>;
  createService(projectId: string, name: string): Promise<{ id: string }>;
  configureService(serviceId: string, environmentId: string, config: ServiceConfig): Promise<void>;
  listVolumes(projectId: string): Promise<{ id: string; serviceId: string | null; mountPath: string }[]>;
  createVolume(projectId: string, environmentId: string, serviceId: string, mountPath: string): Promise<void>;
  listDomains(projectId: string, environmentId: string, serviceId: string): Promise<string[]>;
  createDomain(environmentId: string, serviceId: string, targetPort: number): Promise<string>;
  /** `serviceId` null = variables compartidas del proyecto. Nunca dispara una publicación. */
  setVariables(projectId: string, environmentId: string, serviceId: string | null, variables: Record<string, string>): Promise<void>;
  serviceState(environmentId: string, serviceId: string): Promise<{ repo: string | null; deployment: { id: string; status: DeployStatus } | null }>;
  connectRepo(serviceId: string, repo: string, branch: string): Promise<void>;
  deploy(serviceId: string, environmentId: string): Promise<void>;
  /** Borra el proyecto con las 48 horas de gracia de Railway. */
  scheduleDelete(projectId: string): Promise<void>;
}

export const OPERACIONES = {
  proyectos: `query Proyectos($workspaceId: String, $after: String) {
    projects(workspaceId: $workspaceId, first: 100, after: $after) {
      edges { node { id name deletedAt environments { edges { node { id name } } } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  crearProyecto: `mutation CrearProyecto($input: ProjectCreateInput!) {
    projectCreate(input: $input) { id name environments { edges { node { id name } } } }
  }`,
  proyecto: `query Proyecto($id: String!) {
    project(id: $id) {
      id
      services { edges { node { id name } } }
      volumes { edges { node { id volumeInstances { edges { node { serviceId mountPath } } } } } }
    }
  }`,
  crearServicio: `mutation CrearServicio($input: ServiceCreateInput!) {
    serviceCreate(input: $input) { id name }
  }`,
  configurarServicio: `mutation ConfigurarServicio($serviceId: String!, $environmentId: String, $input: ServiceInstanceUpdateInput!) {
    serviceInstanceUpdate(serviceId: $serviceId, environmentId: $environmentId, input: $input)
  }`,
  crearVolumen: `mutation CrearVolumen($input: VolumeCreateInput!) {
    volumeCreate(input: $input) { id }
  }`,
  dominios: `query Dominios($projectId: String!, $environmentId: String!, $serviceId: String!) {
    domains(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId) {
      serviceDomains { domain }
    }
  }`,
  crearDominio: `mutation CrearDominio($input: ServiceDomainCreateInput!) {
    serviceDomainCreate(input: $input) { domain }
  }`,
  variables: `mutation Variables($input: VariableCollectionUpsertInput!) {
    variableCollectionUpsert(input: $input)
  }`,
  estadoServicio: `query EstadoServicio($environmentId: String!, $serviceId: String!) {
    serviceInstance(environmentId: $environmentId, serviceId: $serviceId) {
      source { repo }
      latestDeployment { id status }
    }
  }`,
  conectar: `mutation Conectar($id: String!, $input: ServiceConnectInput!) {
    serviceConnect(id: $id, input: $input) { id }
  }`,
  publicar: `mutation Publicar($serviceId: String!, $environmentId: String!) {
    serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId)
  }`,
  borrarProyecto: `mutation BorrarProyecto($id: String!) {
    projectScheduleDelete(id: $id)
  }`,
} as const;

type Edges<T> = { edges: { node: T }[] };
type Fetch = typeof fetch;

export class RailwayClient implements Railway {
  constructor(
    private token: string,
    private workspaceId: string | undefined,
    private fetcher: Fetch = fetch,
    private timeoutMs = 30_000,
  ) {}

  private async gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
      res = await this.fetcher(endpoint(), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(this.timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      throw new RailwayError("network", `Railway no responde: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = await res.text();
    let body: { data?: T; errors?: { message?: string }[] } = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      /* respuesta que no es JSON: se informa abajo con el código HTTP */
    }
    const first = body.errors?.[0]?.message;
    if (res.status === 401 || res.status === 403 || /not authorized|unauthorized/i.test(first ?? ""))
      throw new RailwayError("unauthorized", `Railway rechazó el token de HQ${first ? `: ${first}` : ""}`);
    if (res.status >= 500 || res.status === 429) throw new RailwayError("network", `Railway respondió ${res.status}`);
    if (first) throw new RailwayError("graphql", `Railway: ${first}`.slice(0, 300));
    if (!res.ok || body.data == null) throw new RailwayError("graphql", `Railway respondió ${res.status}`);
    return body.data;
  }

  async findProject(name: string) {
    type P = { id: string; name: string; deletedAt: string | null; environments: Edges<{ id: string; name: string }> };
    let after: string | null = null;
    for (let page = 0; page < 30; page++) {
      const r: { projects: Edges<P> & { pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await this.gql(OPERACIONES.proyectos, {
        workspaceId: this.workspaceId ?? null,
        after,
      });
      const hit = r.projects.edges.map((e) => e.node).find((p) => p.name === name && !p.deletedAt);
      if (hit) return { id: hit.id, environmentId: production(hit.environments) };
      if (!r.projects.pageInfo.hasNextPage || !r.projects.pageInfo.endCursor) return null;
      after = r.projects.pageInfo.endCursor;
    }
    return null;
  }

  async createProject(name: string, description: string) {
    const r = await this.gql<{ projectCreate: { id: string; environments: Edges<{ id: string; name: string }> } }>(OPERACIONES.crearProyecto, {
      input: { name, description, workspaceId: this.workspaceId ?? null, defaultEnvironmentName: "production", isPublic: false, prDeploys: false },
    });
    return { id: r.projectCreate.id, environmentId: production(r.projectCreate.environments) };
  }

  async listServices(projectId: string) {
    const r = await this.gql<{ project: { services: Edges<{ id: string; name: string }> } }>(OPERACIONES.proyecto, { id: projectId });
    return r.project.services.edges.map((e) => e.node);
  }

  async createService(projectId: string, name: string) {
    const r = await this.gql<{ serviceCreate: { id: string } }>(OPERACIONES.crearServicio, { input: { projectId, name } });
    return { id: r.serviceCreate.id };
  }

  async configureService(serviceId: string, environmentId: string, config: ServiceConfig) {
    await this.gql(OPERACIONES.configurarServicio, { serviceId, environmentId, input: config });
  }

  async listVolumes(projectId: string) {
    type V = { id: string; volumeInstances: Edges<{ serviceId: string | null; mountPath: string }> };
    const r = await this.gql<{ project: { volumes: Edges<V> } }>(OPERACIONES.proyecto, { id: projectId });
    return r.project.volumes.edges.flatMap((e) => e.node.volumeInstances.edges.map((i) => ({ id: e.node.id, ...i.node })));
  }

  async createVolume(projectId: string, environmentId: string, serviceId: string, mountPath: string) {
    await this.gql(OPERACIONES.crearVolumen, { input: { projectId, environmentId, serviceId, mountPath } });
  }

  async listDomains(projectId: string, environmentId: string, serviceId: string) {
    const r = await this.gql<{ domains: { serviceDomains: { domain: string }[] } }>(OPERACIONES.dominios, { projectId, environmentId, serviceId });
    return r.domains.serviceDomains.map((d) => d.domain);
  }

  async createDomain(environmentId: string, serviceId: string, targetPort: number) {
    const r = await this.gql<{ serviceDomainCreate: { domain: string } }>(OPERACIONES.crearDominio, { input: { environmentId, serviceId, targetPort } });
    return r.serviceDomainCreate.domain;
  }

  async setVariables(projectId: string, environmentId: string, serviceId: string | null, variables: Record<string, string>) {
    await this.gql(OPERACIONES.variables, {
      input: { projectId, environmentId, ...(serviceId ? { serviceId } : {}), variables, skipDeploys: true },
    });
  }

  async serviceState(environmentId: string, serviceId: string) {
    const r = await this.gql<{ serviceInstance: { source: { repo: string | null } | null; latestDeployment: { id: string; status: DeployStatus } | null } }>(
      OPERACIONES.estadoServicio,
      { environmentId, serviceId },
    );
    return { repo: r.serviceInstance.source?.repo ?? null, deployment: r.serviceInstance.latestDeployment };
  }

  async connectRepo(serviceId: string, repo: string, branch: string) {
    await this.gql(OPERACIONES.conectar, { id: serviceId, input: { repo, branch } });
  }

  async deploy(serviceId: string, environmentId: string) {
    await this.gql(OPERACIONES.publicar, { serviceId, environmentId });
  }

  async scheduleDelete(projectId: string) {
    await this.gql(OPERACIONES.borrarProyecto, { id: projectId });
  }
}

function production(envs: Edges<{ id: string; name: string }>): string | null {
  const all = envs.edges.map((e) => e.node);
  return (all.find((e) => e.name === "production") ?? all[0])?.id ?? null;
}

/** Cliente con el token de HQ. Falla con un mensaje claro si falta la variable. */
export function railwayFromEnv(): Railway {
  const token = readEnv("RAILWAY_API_TOKEN");
  if (!token) throw new RailwayError("not_configured", "Falta el token de Railway en HQ (variable RAILWAY_API_TOKEN).");
  return new RailwayClient(token, readEnv("RAILWAY_WORKSPACE_ID"));
}

export function railwayConfigured(): boolean {
  return !!readEnv("RAILWAY_API_TOKEN");
}
