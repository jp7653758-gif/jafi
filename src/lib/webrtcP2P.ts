import { scanBrowserFile, validateFilenameExtension } from '../utils/fileSecurity';

export interface P2PProgress {
  phase: 'waiting-peer' | 'connecting' | 'transferring' | 'completed' | 'error';
  bytesTransferred: number;
  totalBytes: number;
  message: string;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

async function postSignal(code: string, from: 'sender' | 'receiver', payload: unknown) {
  await fetch(`/api/signal/${encodeURIComponent(code)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, payload }),
  });
}

export function startP2PSenderRoom(
  code: string,
  file: File,
  onProgress: (progress: P2PProgress) => void
): () => void {
  let closed = false;
  let pc: RTCPeerConnection | null = null;
  const es = new EventSource(`/api/signal/${encodeURIComponent(code)}/events?role=sender`);

  onProgress({
    phase: 'waiting-peer',
    bytesTransferred: 0,
    totalBytes: file.size,
    message: `Waiting for receiver to open code ${code}…`,
  });

  const setupPeer = async () => {
    if (pc) pc.close();
    pc = new RTCPeerConnection(RTC_CONFIG);

    const dc = pc.createDataChannel('jalpi-file', { ordered: true });
    dc.binaryType = 'arraybuffer';

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        void postSignal(code, 'sender', { type: 'ice', candidate: event.candidate });
      }
    };

    dc.onopen = async () => {
      onProgress({
        phase: 'transferring',
        bytesTransferred: 0,
        totalBytes: file.size,
        message: `Streaming ${file.name} (original quality) directly to receiver…`,
      });

      dc.send(
        JSON.stringify({
          kind: 'meta',
          name: file.name,
          size: file.size,
          type: file.type || 'application/octet-stream',
        })
      );

      const chunkSize = 64 * 1024;
      let offset = 0;

      while (offset < file.size && !closed) {
        if (dc.bufferedAmount > 4 * 1024 * 1024) {
          await new Promise((r) => setTimeout(r, 25));
          continue;
        }
        const slice = file.slice(offset, offset + chunkSize);
        const buffer = await slice.arrayBuffer();
        dc.send(buffer);
        offset += buffer.byteLength;
        onProgress({
          phase: 'transferring',
          bytesTransferred: offset,
          totalBytes: file.size,
          message: `Direct stream ${Math.round((offset / Math.max(1, file.size)) * 100)}%`,
        });
      }

      if (!closed) {
        dc.send(JSON.stringify({ kind: 'eof' }));
        onProgress({
          phase: 'completed',
          bytesTransferred: file.size,
          totalBytes: file.size,
          message: 'Direct P2P stream finished.',
        });
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await postSignal(code, 'sender', { type: 'offer', sdp: offer });
  };

  es.onmessage = async (event) => {
    if (closed) return;
    try {
      const msg = JSON.parse(event.data) as {
        type: string;
        sdp?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
      };
      if (msg.type === 'receiver-ready') {
        onProgress({
          phase: 'connecting',
          bytesTransferred: 0,
          totalBytes: file.size,
          message: 'Receiver joined. Establishing WebRTC DataChannel…',
        });
        await setupPeer();
      } else if (msg.type === 'answer' && msg.sdp && pc) {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      } else if (msg.type === 'ice' && msg.candidate && pc) {
        await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
      }
    } catch {
      // Ignore malformed signal frames
    }
  };

  return () => {
    closed = true;
    es.close();
    if (pc) pc.close();
  };
}

export function startP2PReceiverSession(
  code: string,
  onProgress: (progress: P2PProgress) => void,
  onFileReceived: (blob: Blob, fileName: string) => void,
  onBlocked?: (filename: string, reason: string, category: string) => void
): () => void {
  let closed = false;
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const es = new EventSource(`/api/signal/${encodeURIComponent(code)}/events?role=receiver`);

  let expectedMeta: { name: string; size: number; type: string } | null = null;
  const chunks: BlobPart[] = [];
  let receivedBytes = 0;

  const terminate = () => {
    closed = true;
    es.close();
    pc.close();
  };

  onProgress({
    phase: 'connecting',
    bytesTransferred: 0,
    totalBytes: 0,
    message: `Connecting to sender room ${code}…`,
  });

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      void postSignal(code, 'receiver', { type: 'ice', candidate: event.candidate });
    }
  };

  pc.ondatachannel = (event) => {
    const dc = event.channel;
    dc.binaryType = 'arraybuffer';
    dc.onmessage = (msgEvent) => {
      if (closed) return;
      if (typeof msgEvent.data === 'string') {
        const ctrl = JSON.parse(msgEvent.data) as {
          kind: string;
          name?: string;
          size?: number;
          type?: string;
        };
        if (ctrl.kind === 'meta') {
          const incomingName = ctrl.name || 'transfer.bin';
          const extRes = validateFilenameExtension(incomingName);
          if (!extRes.safe) {
            const reason =
              extRes.reason || 'Prohibited file extension blocked by receiver browser scanner.';
            onProgress({
              phase: 'error',
              bytesTransferred: 0,
              totalBytes: 0,
              message: `Blocked ${incomingName}: ${reason}`,
            });
            onBlocked?.(incomingName, reason, extRes.category || 'prohibited_extension');
            terminate();
            return;
          }
          expectedMeta = {
            name: incomingName,
            size: ctrl.size || 0,
            type: ctrl.type || 'application/octet-stream',
          };
          onProgress({
            phase: 'transferring',
            bytesTransferred: 0,
            totalBytes: expectedMeta.size,
            message: `Receiving & scanning ${expectedMeta.name}…`,
          });
        } else if (ctrl.kind === 'eof' && expectedMeta) {
          const metaSnapshot = expectedMeta;
          const blob = new Blob(chunks, { type: metaSnapshot.type });
          const fileForScan = new File([blob], metaSnapshot.name, { type: metaSnapshot.type });
          void scanBrowserFile(fileForScan).then((scanRes) => {
            if (!scanRes.safe) {
              const reason =
                scanRes.reason || 'Malicious or disguised payload blocked by receiver browser scan.';
              onProgress({
                phase: 'error',
                bytesTransferred: receivedBytes,
                totalBytes: metaSnapshot.size,
                message: `Blocked ${metaSnapshot.name}: ${reason}`,
              });
              onBlocked?.(metaSnapshot.name, reason, scanRes.category || 'malware_signature');
              terminate();
              return;
            }
            onProgress({
              phase: 'completed',
              bytesTransferred: receivedBytes,
              totalBytes: metaSnapshot.size,
              message: `${metaSnapshot.name} verified & received in original quality.`,
            });
            onFileReceived(blob, metaSnapshot.name);
          });
        }
      } else if (msgEvent.data instanceof ArrayBuffer) {
        chunks.push(msgEvent.data);
        receivedBytes += msgEvent.data.byteLength;
        onProgress({
          phase: 'transferring',
          bytesTransferred: receivedBytes,
          totalBytes: expectedMeta?.size || receivedBytes,
          message: `Receiving original bytes…`,
        });
      }
    };
  };

  es.onopen = () => {
    void postSignal(code, 'receiver', { type: 'receiver-ready' });
  };

  es.onmessage = async (event) => {
    if (closed) return;
    try {
      const msg = JSON.parse(event.data) as {
        type: string;
        sdp?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
      };
      if (msg.type === 'offer' && msg.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await postSignal(code, 'receiver', { type: 'answer', sdp: answer });
      } else if (msg.type === 'ice' && msg.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
      }
    } catch {
      // Ignore malformed signal frames
    }
  };

  return terminate;
}
