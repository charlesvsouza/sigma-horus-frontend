-- Eventos da loja (Hospitalaria → Eventos). Só acréscimos: nada existente muda.
CREATE TABLE "LodgeEvent" (
    "id" TEXT NOT NULL,
    "lodgeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "kindOther" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "description" TEXT,
    "quotaAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "quotaDueDate" TIMESTAMP(3),
    "revenueChartId" TEXT,
    "expenseChartId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "surplusAmount" DOUBLE PRECISION,
    "surplusOutAccountId" TEXT,
    "surplusTroncoAccountId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LodgeEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LodgeEvent_lodgeId_date_idx" ON "LodgeEvent"("lodgeId", "date");
ALTER TABLE "LodgeEvent" ADD CONSTRAINT "LodgeEvent_lodgeId_fkey" FOREIGN KEY ("lodgeId") REFERENCES "Lodge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "LodgeEventParticipant" (
    "id" TEXT NOT NULL,
    "lodgeId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "quotaAmount" DOUBLE PRECISION NOT NULL,
    "accountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LodgeEventParticipant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LodgeEventParticipant_accountId_key" ON "LodgeEventParticipant"("accountId");
CREATE UNIQUE INDEX "LodgeEventParticipant_eventId_memberId_key" ON "LodgeEventParticipant"("eventId", "memberId");
CREATE INDEX "LodgeEventParticipant_lodgeId_eventId_idx" ON "LodgeEventParticipant"("lodgeId", "eventId");
ALTER TABLE "LodgeEventParticipant" ADD CONSTRAINT "LodgeEventParticipant_lodgeId_fkey" FOREIGN KEY ("lodgeId") REFERENCES "Lodge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LodgeEventParticipant" ADD CONSTRAINT "LodgeEventParticipant_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "LodgeEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LodgeEventParticipant" ADD CONSTRAINT "LodgeEventParticipant_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LodgeEventParticipant" ADD CONSTRAINT "LodgeEventParticipant_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Vínculo do lançamento (cota, gasto ou outra receita) ao evento.
ALTER TABLE "Account" ADD COLUMN IF NOT EXISTS "eventId" TEXT;
CREATE INDEX IF NOT EXISTS "Account_eventId_idx" ON "Account"("eventId");
ALTER TABLE "Account" ADD CONSTRAINT "Account_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "LodgeEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "LodgeEvent" TO sigma_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "LodgeEventParticipant" TO sigma_app;

ALTER TABLE "LodgeEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgeEvent" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "LodgeEvent";
CREATE POLICY tenant_isolation ON "LodgeEvent"
  USING ("lodgeId" = current_setting('app.current_lodge_id', true))
  WITH CHECK ("lodgeId" = current_setting('app.current_lodge_id', true));

ALTER TABLE "LodgeEventParticipant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgeEventParticipant" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "LodgeEventParticipant";
CREATE POLICY tenant_isolation ON "LodgeEventParticipant"
  USING ("lodgeId" = current_setting('app.current_lodge_id', true))
  WITH CHECK ("lodgeId" = current_setting('app.current_lodge_id', true));
