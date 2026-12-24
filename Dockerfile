# Karar paneli: derlenmiş arayüz + hafif API (GPU, model veya planlayıcı gerekmez)
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npx vite build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/src \
    SAAT72_PANEL_DATA=/data/panel \
    SAAT72_WEB_DIST=/app/web/dist \
    SAAT72_DB=/data/pilot/kayitlar.db
COPY docker/requirements-api.txt /tmp/req.txt
RUN pip install --no-cache-dir -r /tmp/req.txt && useradd --create-home --uid 1000 app \
    && mkdir -p /data/pilot && chown app /data/pilot
WORKDIR /app
COPY src/saat72/__init__.py src/saat72/
COPY src/saat72/api/ src/saat72/api/
COPY --from=web /web/dist web/dist
USER app
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
CMD ["uvicorn", "saat72.api.app:app", "--host", "0.0.0.0", "--port", "8000"]
