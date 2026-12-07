-- Crédito do irmão (adiantamento, pagamento a maior, outro): o dinheiro entra no caixa uma vez, numa
-- conta a receber marcada como crédito; o uso para quitar captações é um pedido da Tesouraria que só
-- se conclui com o aceite do irmão no portal. Só acréscimos.

ALTER TABLE "Account" ADD COLUMN IF NOT EXISTS "isMemberCredit" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "Account_lodgeId_isMemberCredit_idx" ON "Account"("lodgeId", "isMemberCredit");

CREATE TABLE "MemberCreditRequest" (
    "id" TEXT NOT NULL,
    "lodgeId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "total" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "requestedById" TEXT,
    "requestedByName" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,
    "decisionIp" TEXT,
    "declineReason" TEXT,
    "canceledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MemberCreditRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MemberCreditRequest_lodgeId_memberId_idx" ON "MemberCreditRequest"("lodgeId", "memberId");
CREATE INDEX "MemberCreditRequest_lodgeId_status_idx" ON "MemberCreditRequest"("lodgeId", "status");
ALTER TABLE "MemberCreditRequest" ADD CONSTRAINT "MemberCreditRequest_lodgeId_fkey" FOREIGN KEY ("lodgeId") REFERENCES "Lodge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MemberCreditRequest" ADD CONSTRAINT "MemberCreditRequest_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "MemberCreditRequestItem" (
    "id" TEXT NOT NULL,
    "lodgeId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "paymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MemberCreditRequestItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MemberCreditRequestItem_paymentId_key" ON "MemberCreditRequestItem"("paymentId");
CREATE INDEX "MemberCreditRequestItem_lodgeId_requestId_idx" ON "MemberCreditRequestItem"("lodgeId", "requestId");
CREATE INDEX "MemberCreditRequestItem_accountId_idx" ON "MemberCreditRequestItem"("accountId");
ALTER TABLE "MemberCreditRequestItem" ADD CONSTRAINT "MemberCreditRequestItem_lodgeId_fkey" FOREIGN KEY ("lodgeId") REFERENCES "Lodge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MemberCreditRequestItem" ADD CONSTRAINT "MemberCreditRequestItem_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "MemberCreditRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MemberCreditRequestItem" ADD CONSTRAINT "MemberCreditRequestItem_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MemberCreditRequestItem" ADD CONSTRAINT "MemberCreditRequestItem_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "MemberCreditRequest" TO sigma_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "MemberCreditRequestItem" TO sigma_app;

ALTER TABLE "MemberCreditRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MemberCreditRequest" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "MemberCreditRequest";
CREATE POLICY tenant_isolation ON "MemberCreditRequest"
  USING ("lodgeId" = current_setting('app.current_lodge_id', true))
  WITH CHECK ("lodgeId" = current_setting('app.current_lodge_id', true));

ALTER TABLE "MemberCreditRequestItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MemberCreditRequestItem" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "MemberCreditRequestItem";
CREATE POLICY tenant_isolation ON "MemberCreditRequestItem"
  USING ("lodgeId" = current_setting('app.current_lodge_id', true))
  WITH CHECK ("lodgeId" = current_setting('app.current_lodge_id', true));
