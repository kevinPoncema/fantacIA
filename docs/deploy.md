# Guía de Despliegue y Operación — fantacIA

Esta guía documenta el despliegue real del proyecto mediante **Docker Compose** + **Nginx**, basada en `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf` y `.env.example`.

---

## 1. Arquitectura de contenedores

El stack corre en una red bridge aislada (`fantacia-net`) sin Redis:

| Servicio | Contenedor | Imagen / Build | Puerto expuesto | Rol |
| :--- | :--- | :--- | :--- | :--- |
| **`postgres`** | `fantacia-postgres` | `postgres:16-alpine` | `127.0.0.1:${DB_PORT:-5432}:5432` | Base de datos principal (volumen `pgdata`) con healthcheck `pg_isready`. |
| **`api`** | `fantacia-api` | `./backend/Dockerfile` (`node:20-alpine` multi-stage, usuario `node`) | Solo interno (`3000/tcp`) | Backend NestJS. Conecta a `postgres:5432` y soporta Ollama del host vía `host.docker.internal`. |
| **`web`** | `fantacia-web` | `./frontend/Dockerfile` (Vite build + `nginx:1.27-alpine`) | `0.0.0.0:8080:80` | Sirve la SPA estática y proxea `/api/` al backend en el mismo origen (sin CORS ni buffering SSE). |
| **`minio`** *(opcional)* | `fantacia-minio` | `ghcr.io/coollabsio/minio:latest` (perfil `s3`) | `127.0.0.1:9000:9000`, `127.0.0.1:9001:9001` | Almacenamiento S3-compatible para imágenes (volumen `miniodata`). |
| **`minio-init`** *(opcional)* | `fantacia-minio-init` | `ghcr.io/coollabsio/minio:latest` (perfil `s3`) | Ninguno | Crea automáticamente el bucket `${S3_BUCKET:-fantacia-media}` al iniciar MinIO. |

---

## 2. Requisitos previos

- Docker Engine + Docker Compose v2 (`docker compose`).
- OpenSSL (para generar secretos criptográficos fuertes).
- *(Opcional)* **Ollama** instalado en el host si se usarán modelos locales.

---

## 3. Configuración inicial (`.env`)

1. Copiar la plantilla:
   ```bash
   cp .env.example .env
   chmod 600 .env
   ```

2. Generar secretos independientes (nunca reutilizar la misma clave entre variables):
   ```bash
   # JWT_ACCESS_SECRET y JWT_REFRESH_SECRET
   openssl rand -base64 48
   openssl rand -base64 48

   # APP_MASTER_KEY (EXACTAMENTE 32 bytes codificados en base64 para AES-256-GCM)
   openssl rand -base64 32

   # DICE_ROLL_SIGNING_SECRET (HMAC-SHA256 de tiradas de dado)
   openssl rand -base64 48
   ```

3. Variables clave a revisar en `.env`:
   - `NODE_ENV`: `production` para despliegues reales.
   - `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`.
   - `DB_SYNC`: `true` únicamente en desarrollo inicial; usar **`false`** en producción.
   - `OLLAMA_BASE_URL`: `http://host.docker.internal:11434/v1` si Ollama corre en el host.
   - `OPENROUTER_APP_URL` / `OPENROUTER_APP_NAME`: cabeceras enviadas a OpenRouter.
   - `S3_ENABLED`: `false` deshabilita y rechaza subida de archivos y generación de imágenes IA; `true` requiere `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`.
   - `SEED_SYSTEM_PASSWORD` *(opcional)*: contraseña para `system1` del seeder idempotente de personajes globales (si se omite, genera un secreto aleatorio que no se registra en logs).

---

## 4. Arranque del stack

### Sin almacenamiento S3 / MinIO (`S3_ENABLED=false`)
```bash
docker compose up -d --build
```

### Con MinIO incluido (`S3_ENABLED=true`)
```bash
docker compose --profile s3 up -d --build
```

### Acceso
- **Local:** `http://localhost:8080`
- **Red local (móvil / otros equipos):** `http://<IP_DEL_SERVIDOR>:8080` (el contenedor `web` escucha en `0.0.0.0:8080`).
- **Consola MinIO** *(si perfil `s3` está activo)*: `http://127.0.0.1:9001` (solo loopback).

---

## 5. Actualización y reconstrucción tras cambios de código

### Todo el stack (backend + frontend)
```bash
docker compose up -d --build api web
```

### Solo frontend (`web`)
```bash
docker compose up -d --build web
```

### Solo backend (`api`)
```bash
docker compose up -d --build api
```

---

## 6. Configuración clave de Nginx (`frontend/nginx.conf`)

- **Mismo origen (`/api/` → `http://api:3000`):** evita errores CORS y mantiene las cookies `HttpOnly` (`rp_refresh_token`) bajo el mismo dominio.
- **Streaming SSE sin buffering:**
  - `proxy_buffering off;`
  - `proxy_cache off;`
  - `proxy_read_timeout 300s;` / `proxy_send_timeout 300s;`
  - `chunked_transfer_encoding on;`
  - `gzip_types` **no incluye** `text/event-stream`.
- **Límite de subida:** `client_max_body_size 10m;` (alineado con `MEDIA_MAX_UPLOAD_MB=5` por defecto).
- **SPA fallback:** `try_files $uri $uri/ /index.html;` para rutas de Vue Router.
- **Caché de assets:** `expires 1y; Cache-Control: "public, immutable"` en `/assets/`.

---

## 7. Operación, logs y respaldos de PostgreSQL

### Estado y logs
```bash
docker compose ps
docker logs -f --tail 100 fantacia-api
docker logs -f --tail 100 fantacia-web
```

### Respaldo manual de la base de datos
```bash
docker exec fantacia-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' > backup-$(date +%Y%m%d-%H%M).sql
```

### Restauración desde respaldo SQL
```bash
cat backup-YYYYMMDD-HHMM.sql | docker exec -i fantacia-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

### Respaldos JSON de usuario
Además de `pg_dump`, la aplicación ofrece exportación/importación autocontenida en JSON desde `/api/backup/export/...` (incluye personajes, etiquetas, lorebooks, `gameState`, resúmenes y mensajes; excluye siempre `ai_credentials`, `sessions` y `password_hash`).

---

## 8. Conexión a Ollama en el host

`docker-compose.yml` declara `extra_hosts: ["host.docker.internal:host-gateway"]` en el servicio `api`.
En el host Linux, asegúrate de que Ollama escuche en una interfaz accesible desde el puente Docker (p. ej. `OLLAMA_HOST=0.0.0.0:11434`) y configura en `.env`:

```env
OLLAMA_BASE_URL=http://host.docker.internal:11434/v1
```

---

## 9. Checklist para exposición fuera de LAN (producción)

1. Colocar un proxy inverso con **HTTPS / TLS** delante del puerto `8080` (Caddy, Traefik o Nginx del host).
2. Cambiar `NODE_ENV=production` y `DB_SYNC=false`.
3. Verificar que `postgres` (`5432`) y `minio` (`9000`/`9001`) sigan ligados únicamente a `127.0.0.1`.
4. Confirmar que `.env` tiene permisos `600`, no está versionado en Git y usa secretos únicos e independientes.
5. Resguardar `APP_MASTER_KEY` fuera del servidor: **perderla impide descifrar** las API keys guardadas en `ai_credentials`.
6. Configurar respaldos automáticos periódicos de `pgdata` (y `miniodata` si `S3_ENABLED=true`).
