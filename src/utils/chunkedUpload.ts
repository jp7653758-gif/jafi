export const DEFAULT_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB (well below 32 MiB proxy limits)

export interface UploadChunkSpec {
  chunkIndex: number;
  totalChunks: number;
  start: number;
  end: number;
}

export interface ChunkedUploadSecurityRejection {
  ok: false;
  blocked: true;
  category?: string;
  label?: string;
  reason?: string;
  error?: string;
}

export interface ChunkedUploadSuccess {
  ok: true;
  bytesStored: number;
}

export type ChunkedUploadOutcome = ChunkedUploadSuccess | ChunkedUploadSecurityRejection;

export function planFileChunks(
  fileSize: number,
  chunkSize: number = DEFAULT_UPLOAD_CHUNK_BYTES
): UploadChunkSpec[] {
  const safeChunkSize = Math.max(1024, Math.floor(chunkSize));
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    return [{ chunkIndex: 0, totalChunks: 1, start: 0, end: 0 }];
  }
  const totalChunks = Math.max(1, Math.ceil(fileSize / safeChunkSize));
  const chunks: UploadChunkSpec[] = [];
  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * safeChunkSize;
    const end = Math.min(fileSize, start + safeChunkSize);
    chunks.push({ chunkIndex, totalChunks, start, end });
  }
  return chunks;
}

export function isRetryableUploadStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export function parseUploadErrorResponse(
  status: number,
  rawBody: string,
  filename: string
): {
  error: string;
  blocked: boolean;
  category?: string;
  label?: string;
  reason?: string;
} {
  let parsed: {
    error?: string;
    blocked?: boolean;
    category?: string;
    label?: string;
    reason?: string;
  } = {};

  if (rawBody) {
    try {
      const json = JSON.parse(rawBody);
      if (json && typeof json === 'object') {
        parsed = json;
      }
    } catch {
      // Non-JSON response from proxy/gateway (e.g., 413 HTML)
    }
  }

  const blocked = status === 422 || Boolean(parsed.blocked);
  if (parsed.error || parsed.reason) {
    return {
      error: parsed.error || parsed.reason || `Upload rejected for ${filename}.`,
      blocked,
      category: parsed.category,
      label: parsed.label,
      reason: parsed.reason,
    };
  }

  if (status === 413) {
    return {
      error: `Upload chunk for ${filename} exceeded the server request limit.`,
      blocked: false,
    };
  }

  if (isRetryableUploadStatus(status)) {
    return {
      error: `Temporary connection issue (HTTP ${status}) while uploading ${filename}. Please retry.`,
      blocked: false,
    };
  }

  return {
    error: `Failed uploading ${filename} to server vault${status ? ` (HTTP ${status})` : ''}.`,
    blocked: false,
  };
}

function waitMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function uploadFileInChunks(params: {
  transferCode: string;
  fileIndex: number;
  file: Blob;
  fileName: string;
  contentType?: string;
  chunkSize?: number;
  maxRetries?: number;
  retryDelayBaseMs?: number;
  onBytesUploaded?: (uploadedBytesForThisFile: number) => void;
  fetchFn?: typeof fetch;
}): Promise<ChunkedUploadOutcome> {
  const {
    transferCode,
    fileIndex,
    file,
    fileName,
    contentType,
    chunkSize = DEFAULT_UPLOAD_CHUNK_BYTES,
    maxRetries = 3,
    retryDelayBaseMs = 350,
    onBytesUploaded,
    fetchFn = fetch,
  } = params;

  const chunks = planFileChunks(file.size, chunkSize);
  const safeContentType = (contentType || '').trim() || 'application/octet-stream';
  const encodedName = encodeURIComponent(fileName);

  for (const chunk of chunks) {
    const chunkBlob = file.size > 0 ? file.slice(chunk.start, chunk.end) : file;
    const url =
      `/api/transfers/${encodeURIComponent(transferCode)}/file` +
      `?index=${encodeURIComponent(String(fileIndex))}` +
      `&chunkIndex=${encodeURIComponent(String(chunk.chunkIndex))}` +
      `&totalChunks=${encodeURIComponent(String(chunk.totalChunks))}` +
      `&offset=${encodeURIComponent(String(chunk.start))}` +
      `&totalSize=${encodeURIComponent(String(file.size))}`;

    let lastError: Error | null = null;
    let chunkSucceeded = false;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: {
            'Content-Type': safeContentType,
            'x-file-name': encodedName,
          },
          body: chunkBlob,
        });

        if (res.ok) {
          chunkSucceeded = true;
          onBytesUploaded?.(chunk.end);
          break;
        }

        const rawBody = await res.text().catch(() => '');
        const errInfo = parseUploadErrorResponse(res.status, rawBody, fileName);

        if (errInfo.blocked) {
          return {
            ok: false,
            blocked: true,
            category: errInfo.category,
            label: errInfo.label,
            reason: errInfo.reason,
            error: errInfo.error,
          };
        }

        lastError = new Error(errInfo.error);
        if (!isRetryableUploadStatus(res.status) || attempt >= maxRetries) {
          throw lastError;
        }
      } catch (err) {
        const errorObj = err instanceof Error ? err : new Error(`Failed uploading ${fileName} to server vault.`);
        lastError = errorObj;
        // Do not retry non-retryable HTTP errors already thrown above unless it's a network error
        const isNetworkError = errorObj.name === 'TypeError' || /network|fetch|timeout|connection/i.test(errorObj.message);
        if (!isNetworkError && !/HTTP (408|429|500|502|503|504)/.test(errorObj.message)) {
          throw errorObj;
        }
        if (attempt >= maxRetries) {
          throw errorObj;
        }
      }

      await waitMs(retryDelayBaseMs * Math.pow(2, attempt));
    }

    if (!chunkSucceeded) {
      throw lastError || new Error(`Failed uploading ${fileName} to server vault.`);
    }
  }

  return { ok: true, bytesStored: file.size };
}
