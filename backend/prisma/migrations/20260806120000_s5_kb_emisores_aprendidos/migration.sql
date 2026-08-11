-- CreateTable
CREATE TABLE "emisores_aprendidos" (
    "id" TEXT NOT NULL,
    "organizacion_id" TEXT NOT NULL,
    "huella" TEXT,
    "cuit" TEXT,
    "nombre" TEXT,
    "destino" TEXT,
    "fingerprint" JSONB,
    "anclas" JSONB NOT NULL DEFAULT '[]',
    "confirmaciones" INTEGER NOT NULL DEFAULT 1,
    "verificaciones" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "emisores_aprendidos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "emisores_aprendidos_organizacion_id_huella_key" ON "emisores_aprendidos"("organizacion_id", "huella");

-- CreateIndex
CREATE INDEX "emisores_aprendidos_organizacion_id_cuit_idx" ON "emisores_aprendidos"("organizacion_id", "cuit");
