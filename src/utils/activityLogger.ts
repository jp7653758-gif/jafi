import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  ActivityActionType,
  DeliveryMode,
  RoleType,
  SecurityRejectionCategory,
} from '../types/jalpi';

export interface ActivityLogInput {
  userId: string;
  actorId: string;
  actorRole: RoleType | 'system';
  actorLabel: string;
  actionType: ActivityActionType;
  targetRecordId: string;
  previousValue?: string;
  updatedValue?: string;
  details: string;
}

export interface SecurityRejectionInput {
  userId: string;
  actorLabel: string;
  filename: string;
  fileSize: number;
  declaredType: string;
  mode: DeliveryMode;
  category: SecurityRejectionCategory;
  reason: string;
}

function generateLogId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export const ActivityLogger = {
  async record(
    input: ActivityLogInput,
    options?: { token?: string; skipServer?: boolean }
  ): Promise<void> {
    const id = generateLogId('act');

    if (!options?.skipServer && options?.token) {
      try {
        await fetch('/api/activity', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${options.token}`,
          },
          body: JSON.stringify(input),
        });
      } catch {
        // Backend logging is best-effort alongside local UI action
      }
    }

    if (auth.currentUser) {
      const path = `activityLogs/${id}`;
      try {
        await setDoc(doc(db, 'activityLogs', id), {
          id,
          userId: (input.userId || auth.currentUser.uid).slice(0, 128),
          actorId: auth.currentUser.uid,
          actorRole: input.actorRole,
          actorLabel: input.actorLabel.slice(0, 160),
          actionType: input.actionType,
          targetRecordId: input.targetRecordId.slice(0, 160),
          ...(input.previousValue !== undefined
            ? { previousValue: input.previousValue.slice(0, 400) }
            : {}),
          ...(input.updatedValue !== undefined
            ? { updatedValue: input.updatedValue.slice(0, 400) }
            : {}),
          details: input.details.slice(0, 400),
          timestamp: serverTimestamp(),
        });
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, path);
        } catch {
          // Structured error logged via handleFirestoreError
        }
      }
    }
  },

  async recordSecurityRejection(
    input: SecurityRejectionInput,
    options?: { token?: string }
  ): Promise<void> {
    const id = generateLogId('rej');

    try {
      await fetch('/api/security/rejections', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
        body: JSON.stringify(input),
      });
    } catch {
      // Ignored if offline
    }

    if (auth.currentUser) {
      const path = `securityRejections/${id}`;
      try {
        await setDoc(doc(db, 'securityRejections', id), {
          id,
          userId: auth.currentUser.uid,
          actorLabel: input.actorLabel.slice(0, 160),
          filename: input.filename.slice(0, 240),
          fileSize: Math.max(0, Math.floor(input.fileSize)),
          declaredType: input.declaredType.slice(0, 120),
          mode: input.mode,
          category: input.category,
          reason: input.reason.slice(0, 400),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, path);
        } catch {
          // Structured error logged via handleFirestoreError
        }
      }
    }
  },
};
