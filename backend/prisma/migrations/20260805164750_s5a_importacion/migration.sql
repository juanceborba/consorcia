-- CreateTable
CREATE TABLE "importaciones" (
    "id" TEXT NOT NULL,
    "organizacion_id" TEXT NOT NULL,
    "edificio_id" TEXT NOT NULL,
    "hash_archivo" TEXT NOT NULL,
    "nombre_archivo" TEXT NOT NULL,
    "formato_detectado" TEXT,
    "tamano_bytes" INTEGER NOT NULL,
    "storage_driver" TEXT,
    "storage_key" TEXT,
    "motor" TEXT,
    "capa" TEXT,
    "ruta_extraccion" TEXT,
    "estado_extraccion" TEXT NOT NULL,
    "motivo_revision" TEXT,
    "destino_detectado" TEXT,
    "emisor_detectado" TEXT,
    "es_tipologia_nueva" BOOLEAN NOT NULL DEFAULT true,
    "layout_fingerprint" JSONB,
    "campos_detectados" JSONB,
    "crudo" JSONB,
    "subido_por" TEXT NOT NULL,
    "origen_upload" TEXT NOT NULL DEFAULT 'archivo',
    "confirmado_por" TEXT,
    "confirmado_at" TIMESTAMP(3),
    "campos_editados" JSONB,
    "estado" TEXT NOT NULL DEFAULT 'borrador',
    "entidades_creadas" JSONB,
    "motivo_descarte" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "importaciones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "importaciones_organizacion_id_edificio_id_idx" ON "importaciones"("organizacion_id", "edificio_id");

-- CreateIndex
CREATE INDEX "importaciones_organizacion_id_edificio_id_hash_archivo_idx" ON "importaciones"("organizacion_id", "edificio_id", "hash_archivo");

-- CreateIndex
CREATE INDEX "importaciones_organizacion_id_estado_idx" ON "importaciones"("organizacion_id", "estado");

-- AddForeignKey
ALTER TABLE "importaciones" ADD CONSTRAINT "importaciones_edificio_id_fkey" FOREIGN KEY ("edificio_id") REFERENCES "edificios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
