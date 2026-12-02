import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UPLOAD_CHUNK_BYTES,
  parseUploadErrorResponse,
  planFileChunks,
  uploadFileInChunks,
} from './chunkedUpload';

test('planFileChunks splits files > chunkSize into sequential slices and handles 0-byte files', () => {
  const empty = planFileChunks(0, 1024);
  assert.deepEqual(empty, [{ chunkIndex: 0, totalChunks: 1, start: 0, end: 0 }]);

  const exact = planFileChunks(16 * 1024 * 1024, DEFAULT_UPLOAD_CHUNK_BYTES);
  assert.equal(exact.length, 2);
  assert.deepEqual(exact[0], { chunkIndex: 0, totalChunks: 2, start: 0, end: 8 * 1024 * 1024 });
  assert.deepEqual(exact[1], {
    chunkIndex: 1,
    totalChunks: 2,
    start: 8 * 1024 * 1024,
    end: 16 * 1024 * 1024,
  });

  // 78,379,131 bytes (ConvoNote by Jalpi new.mp4) -> 10 chunks <= 8 MiB each
  const mp4Chunks = planFileChunks(78379131, DEFAULT_UPLOAD_CHUNK_BYTES);
  assert.equal(mp4Chunks.length, 10);
  assert.equal(mp4Chunks[0].start, 0);
  assert.equal(mp4Chunks[mp4Chunks.length - 1].end, 78379131);
  for (const c of mp4Chunks) {
    assert.ok(c.end - c.start <= DEFAULT_UPLOAD_CHUNK_BYTES);
  }
});

test('parseUploadErrorResponse distinguishes JSON errors, security blocks, and non-JSON proxy 413 errors', () => {
  const jsonErr = parseUploadErrorResponse(404, JSON.stringify({ error: 'Transfer session not found.' }), 'video.mp4');
  assert.equal(jsonErr.error, 'Transfer session not found.');
  assert.equal(jsonErr.blocked, false);

  const secErr = parseUploadErrorResponse(
    422,
    JSON.stringify({ blocked: true, category: 'malware_signature', reason: 'EICAR found' }),
    'bad.pdf'
  );
  assert.equal(secErr.blocked, true);
  assert.equal(secErr.category, 'malware_signature');

  const html413 = parseUploadErrorResponse(413, '<html><body>413 Request Entity Too Large</body></html>', 'video.mp4');
  assert.equal(html413.blocked, false);
  assert.match(html413.error, /exceeded the server request limit/i);
});

test('uploadFileInChunks uploads multi-chunk payload, retries transient 503, and tracks byte progress', async () => {
  const payload = new Uint8Array(2500);
  payload.fill(65);
  const blob = new Blob([payload], { type: 'video/mp4' });

  const calls: Array<{ url: string; size: number; contentType: string | null }> = [];
  const progressEvents: number[] = [];
  let transientFailures = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const bodyBlob = init?.body as Blob;
    const headers = init?.headers as Record<string, string>;

    // Fail once on second chunk with 503 to verify retry
    if (url.includes('chunkIndex=1') && transientFailures === 0) {
      transientFailures++;
      return new Response('Service Unavailable', { status: 503 });
    }

    calls.push({
      url,
      size: bodyBlob.size,
      contentType: headers['Content-Type'] || null,
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const outcome = await uploadFileInChunks({
    transferCode: 'ABCD1234',
    fileIndex: 18,
    file: blob,
    fileName: 'ConvoNote by Jalpi new.mp4',
    contentType: '',
    chunkSize: 1024,
    retryDelayBaseMs: 0,
    onBytesUploaded: (bytes) => progressEvents.push(bytes),
    fetchFn: mockFetch,
  });

  assert.deepEqual(outcome, { ok: true, bytesStored: 2500 });
  assert.equal(transientFailures, 1);
  assert.equal(calls.length, 3);
  assert.deepEqual(
    calls.map((c) => c.size),
    [1024, 1024, 452]
  );
  assert.equal(calls[0].contentType, 'application/octet-stream');
  assert.ok(calls[0].url.includes('index=18&chunkIndex=0&totalChunks=3&offset=0&totalSize=2500'));
  assert.deepEqual(progressEvents, [1024, 2048, 2500]);
});

test('uploadFileInChunks returns blocked outcome cleanly on 422 without retrying', async () => {
  const blob = new Blob([new Uint8Array(512)], { type: 'application/pdf' });
  let attempts = 0;

  const mockFetch: typeof fetch = async () => {
    attempts++;
    return new Response(
      JSON.stringify({
        blocked: true,
        category: 'script_payload',
        label: 'Malicious content',
        reason: 'PDF contains active /JavaScript',
      }),
      { status: 422, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const outcome = await uploadFileInChunks({
    transferCode: 'TEST9999',
    fileIndex: 0,
    file: blob,
    fileName: 'report.pdf',
    chunkSize: 1024,
    retryDelayBaseMs: 0,
    fetchFn: mockFetch,
  });

  assert.equal(attempts, 1);
  assert.equal(outcome.ok, false);
  if (!outcome.ok) {
    assert.equal(outcome.blocked, true);
    assert.equal(outcome.category, 'script_payload');
  }
});
