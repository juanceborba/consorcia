-- AlterTable
ALTER TABLE "documentos" ADD COLUMN "gasto_id" TEXT;

-- CreateIndex
CREATE INDEX "documentos_gasto_id_idx" ON "documentos"("gasto_id");

-- AddForeignKey
ALTER TABLE "documentos" ADD CONSTRAINT "documentos_gasto_id_fkey" FOREIGN KEY ("gasto_id") REFERENCES "gastos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
