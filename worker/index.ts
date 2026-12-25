const ALLOWED_PREFIXES = [
  "attendance/",
  "program-photos/",
  "skp-proof/",
  "leave-evidence/",
  "ho-signed/",
  "expense-receipts/",
  "transfer-proof/",
  "violation-evidence/",
  "uploads/",
];

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

function sanitizeObjectKey(rawKey: string): string | null {
  const decoded = decodeURIComponent(rawKey).replace(/^\/+/, "").trim();
  if (!decoded || decoded.length > 300) return null;
  if (decoded.includes("..") || decoded.includes("\\") || decoded.includes("\0")) return null;
  if (!/^[a-zA-Z0-9/_., -]+$/.test(decoded)) return null;
  if (!ALLOWED_PREFIXES.some((prefix) => decoded.startsWith(prefix))) return null;
  return decoded;
}

function isAllowedContentType(contentType: string): boolean {
  const ct = contentType.split(";")[0].trim().toLowerCase();
  if (!ct) return true;
  return (
    ct.startsWith("image/") ||
    ct === "application/pdf" ||
    ct === "application/msword" ||
    ct.startsWith("application/vnd.openxmlformats-officedocument.") ||
    ct === "application/octet-stream"
  );
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/media/health") {
      return jsonResponse({
        ok: true,
        storage: "cloudflare-r2",
        bucket: "fieldforce-hub-media",
        hasBinding: Boolean(env.MEDIA_BUCKET),
      });
    }

    if (url.pathname.startsWith("/api/media/")) {
      if (!env.MEDIA_BUCKET) {
        return jsonResponse({ ok: false, error: "Binding R2 MEDIA_BUCKET belum dikonfigurasi." }, 500);
      }

      const rawKey = url.pathname.slice("/api/media/".length);
      const objectKey = sanitizeObjectKey(rawKey);
      if (!objectKey) {
        return jsonResponse({ ok: false, error: "Key objek R2 tidak valid." }, 400);
      }

      try {
        if (request.method === "PUT") {
          const contentLength = Number(request.headers.get("content-length") || "0");
          if (contentLength > MAX_UPLOAD_BYTES) {
            return jsonResponse({ ok: false, error: "Ukuran file melebihi batas 15 MB." }, 413);
          }

          const contentType =
            request.headers.get("content-type") || "application/octet-stream";
          if (!isAllowedContentType(contentType)) {
            return jsonResponse(
              { ok: false, error: `Tipe file tidak diizinkan: ${contentType}` },
              415
            );
          }

          const fileName = request.headers.get("x-file-name") || objectKey.split("/").pop() || "file";
          const safeFileName = fileName.replace(/["\r\n]/g, "_");

          const uploaded = await env.MEDIA_BUCKET.put(objectKey, request.body, {
            httpMetadata: {
              contentType,
              contentDisposition: `inline; filename="${safeFileName}"`,
              cacheControl: "public, max-age=31536000, immutable",
            },
            customMetadata: {
              originalName: safeFileName,
              uploadedAt: new Date().toISOString(),
            },
          });

          if (!uploaded) {
            return jsonResponse({ ok: false, error: "Gagal menyimpan objek ke R2." }, 500);
          }

          return jsonResponse(
            {
              ok: true,
              key: uploaded.key,
              url: `/api/media/${uploaded.key}`,
              size: uploaded.size,
              contentType,
              etag: uploaded.httpEtag,
            },
            201
          );
        }

        if (request.method === "GET" || request.method === "HEAD") {
          const object = await env.MEDIA_BUCKET.get(objectKey, {
            onlyIf: request.headers,
          });

          if (object === null) {
            return jsonResponse({ ok: false, error: "File tidak ditemukan di R2." }, 404);
          }

          const headers = new Headers();
          object.writeHttpMetadata(headers);
          headers.set("etag", object.httpEtag);
          if (!headers.has("cache-control")) {
            headers.set("cache-control", "public, max-age=31536000, immutable");
          }
          headers.set("x-storage-provider", "cloudflare-r2");

          // Conditional GET (If-None-Match) returns object without body
          if (!("body" in object) || !object.body) {
            return new Response(null, { status: 304, headers });
          }

          return new Response(request.method === "HEAD" ? null : object.body, {
            status: 200,
            headers,
          });
        }

        if (request.method === "DELETE") {
          await env.MEDIA_BUCKET.delete(objectKey);
          return jsonResponse({ ok: true, deleted: objectKey });
        }

        return jsonResponse({ ok: false, error: "Method tidak diizinkan." }, 405);
      } catch (err) {
        console.error(
          JSON.stringify({
            event: "r2_media_error",
            method: request.method,
            key: objectKey,
            message: err instanceof Error ? err.message : String(err),
          })
        );
        return jsonResponse({ ok: false, error: "Terjadi kesalahan pada layanan media R2." }, 500);
      }
    }

    return jsonResponse({ ok: false, error: "Endpoint tidak ditemukan." }, 404);
  },
} satisfies ExportedHandler<Env>;
