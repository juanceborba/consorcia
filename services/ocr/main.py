"""services/ocr/main.py — ConsorcIA OCR Service (scaffold inicial).

Spec: PRD-02-02 §8 (baidu/Unlimited-OCR sobre FastAPI).

El modelo Unlimited-OCR requiere GPU NVIDIA (CUDA 12.9). En desarrollo local
sin GPU el servicio levanta igual, pero /health responde 503 (degraded):
verde significa "el modelo está cargado", no "FastAPI arrancó" (PRD-05-08
§6.6). POST /parse devuelve 501 hasta que el modelo esté disponible.
"""

import os

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse

app = FastAPI(title="ConsorcIA OCR Service", version="0.1.0")

MODEL_PATH = os.getenv("MODEL_PATH", "/models/unlimited-ocr")
# El modelo se carga lazy en el primer /parse cuando haya GPU disponible.
_model = None


@app.get("/health")
def health():
    # PRD-05-08 §6.6: `model_loaded: false` DEBE fallar el healthcheck.
    # Antes devolvía 200 siempre y el verde significaba "FastAPI arrancó",
    # no "el OCR funciona" — el compose lo marcaba sano con un scaffold de
    # 46 líneas que responde 501 en /parse. Verde = modelo cargado.
    payload = {
        "service": "consorcia-ocr",
        "model_loaded": _model is not None,
        "model_path": MODEL_PATH,
    }
    if _model is None:
        return JSONResponse(
            status_code=503,
            content={**payload, "status": "degraded"},
        )
    return {**payload, "status": "ok"}


@app.post("/parse")
def parse_document():
    """Parseo de PDFs de expensas con Unlimited-OCR (requiere GPU)."""
    if _model is None:
        raise HTTPException(
            status_code=501,
            detail=(
                "Modelo Unlimited-OCR no cargado: requiere GPU NVIDIA. "
                "Levantar con profile gpu en un host CUDA, o usar "
                "Nemotron Nano 12B VL como fallback (PRD-02-02 §8.3)."
            ),
        )
    # TODO(PRD-04-07 Importación Inteligente): implementar parseo real.
    raise HTTPException(status_code=501, detail="No implementado aún")
