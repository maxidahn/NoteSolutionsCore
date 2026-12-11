-- Rol Marketing y registro de corridas de los agentes
ALTER TYPE "AgentRole" ADD VALUE 'MARKETING';

CREATE TYPE "AgentRunStatus" AS ENUM ('EN_CURSO', 'LISTO', 'ESPERA_APROBACION', 'FALLO');

CREATE TABLE "AgentRun" (
    "id" TEXT NOT NULL,
    "agentTokenId" TEXT,
    "role" "AgentRole" NOT NULL,
    "agentName" TEXT NOT NULL,
    "task" TEXT NOT NULL,
    "brand" TEXT,
    "skills" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "AgentRunStatus" NOT NULL DEFAULT 'EN_CURSO',
    "summary" TEXT,
    "deliverableUrl" TEXT,
    "approvalId" TEXT,
    "costUsd" DECIMAL(10,4),
    "tokens" INTEGER,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentRun_startedAt_idx" ON "AgentRun"("startedAt");
CREATE INDEX "AgentRun_role_startedAt_idx" ON "AgentRun"("role", "startedAt");

ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_agentTokenId_fkey" FOREIGN KEY ("agentTokenId") REFERENCES "AgentToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;
