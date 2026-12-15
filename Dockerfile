# One container, one address: dashboard at /, phone page at /bedside/, API at /api. See docs/HOSTING.md.
FROM node:24-slim AS pages
WORKDIR /app
COPY shared shared
COPY bedside bedside
COPY dashboard dashboard
RUN npm ci --prefix bedside && npm run build --prefix bedside
RUN npm ci --prefix dashboard && npm run build --prefix dashboard

FROM python:3.11-slim
WORKDIR /app/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app app
COPY shared /app/shared
# The phone reads the learned-fusion parameters from here (/api/fusion/model).
COPY training/bootstrap_model.json /app/training/bootstrap_model.json
COPY --from=pages /app/bedside/dist /app/bedside/dist
COPY --from=pages /app/dashboard/dist /app/dashboard/dist
ENV SERVE_PAGES=true
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
