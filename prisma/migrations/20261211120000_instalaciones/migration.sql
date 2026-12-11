-- Instalaciones propias (un proyecto de Railway por suscripción de un producto PER_CUSTOMER).
-- CreateEnum
CREATE TYPE "InstallationStatus" AS ENUM ('PENDIENTE', 'EN_CURSO', 'LISTA', 'ERROR', 'ELIMINADA');

-- CreateTable
CREATE TABLE "Installation" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "status" "InstallationStatus" NOT NULL DEFAULT 'PENDIENTE',
    "step" TEXT NOT NULL DEFAULT 'proyecto',
    "projectId" TEXT,
    "environmentId" TEXT,
    "services" JSONB,
    "url" TEXT,
    "sendInvite" BOOLEAN NOT NULL DEFAULT true,
    "inviteSentAt" TIMESTAMP(3),
    "inviteError" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lockedUntil" TIMESTAMP(3),
    "stepStartedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Installation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Installation_subscriptionId_key" ON "Installation"("subscriptionId");

-- CreateIndex
CREATE INDEX "Installation_status_idx" ON "Installation"("status");

-- AddForeignKey
ALTER TABLE "Installation" ADD CONSTRAINT "Installation_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
