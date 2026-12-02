import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateEmail,
  updatePassword,
} from 'firebase/auth';
import { Timestamp, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type { AuthAccount, MonthlyInvoiceRecord, TransferHistoryRecord } from '../types/jalpi';

export async function syncFirebaseUserRegister(
  email: string,
  password: string,
  account: AuthAccount
): Promise<void> {
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    const uid = cred.user.uid;
    const refDoc = doc(db, 'referralCodes', account.referralCode);
    await setDoc(refDoc, {
      code: account.referralCode,
      ownerUid: uid,
      referrerLabel: account.displayName.slice(0, 80),
      createdAt: serverTimestamp(),
    });
    const userDoc = doc(db, 'users', uid);
    await setDoc(userDoc, {
      uid,
      email: (account.email || email).slice(0, 320),
      displayName: account.displayName.slice(0, 120),
      preferredCurrency: account.preferredCurrency,
      status: account.status,
      monthlyBillingPaused: Boolean(account.monthlyBillingPaused),
      referralCode: account.referralCode,
      creditGb: Math.max(0, Math.floor(account.creditGb)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    // If Firebase Console Email/Password provider isn't toggled on yet, keep app usable via backend RBAC
    if (
      code === 'auth/operation-not-allowed' ||
      code === 'auth/email-already-in-use' ||
      code === 'auth/network-request-failed'
    ) {
      return;
    }
    try {
      handleFirestoreError(err, OperationType.WRITE, 'users');
    } catch {
      // Logged cleanly
    }
  }
}

export async function syncFirebaseUserLogin(
  email: string,
  password: string,
  account: AuthAccount
): Promise<void> {
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const uid = cred.user.uid;
    const userRef = doc(db, 'users', uid);
    const existing = await getDoc(userRef);
    if (!existing.exists()) {
      await setDoc(doc(db, 'referralCodes', account.referralCode), {
        code: account.referralCode,
        ownerUid: uid,
        referrerLabel: account.displayName.slice(0, 80),
        createdAt: serverTimestamp(),
      }).catch(() => undefined);
      await setDoc(userRef, {
        uid,
        email: (account.email || email).slice(0, 320),
        displayName: account.displayName.slice(0, 120),
        preferredCurrency: account.preferredCurrency,
        status: account.status,
        monthlyBillingPaused: Boolean(account.monthlyBillingPaused),
        referralCode: account.referralCode,
        creditGb: Math.max(0, Math.floor(account.creditGb)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        email: (account.email || email).slice(0, 320),
        displayName: account.displayName.slice(0, 120),
        preferredCurrency: account.preferredCurrency,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (
      code === 'auth/operation-not-allowed' ||
      code === 'auth/user-not-found' ||
      code === 'auth/wrong-password' ||
      code === 'auth/invalid-credential' ||
      code === 'auth/network-request-failed'
    ) {
      return;
    }
    try {
      handleFirestoreError(err, OperationType.WRITE, 'users');
    } catch {
      // Logged cleanly
    }
  }
}

export async function syncFirebaseUserLogout(): Promise<void> {
  try {
    if (auth.currentUser) {
      await signOut(auth);
    }
  } catch {
    // Ignore sign-out errors
  }
}

export async function syncFirebaseAccountCredentials(params: {
  newEmail?: string;
  newPassword?: string;
  displayName?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    if (params.newEmail && params.newEmail !== user.email) {
      await updateEmail(user, params.newEmail);
    }
    if (params.newPassword) {
      await updatePassword(user, params.newPassword);
    }
    if (params.newEmail || params.displayName) {
      await updateDoc(doc(db, 'users', user.uid), {
        ...(params.newEmail ? { email: params.newEmail.slice(0, 320) } : {}),
        ...(params.displayName ? { displayName: params.displayName.slice(0, 120) } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Re-authentication or provider toggle may be needed; backend RBAC remains authoritative
  }
}

export async function syncFirebaseTransferRecord(record: TransferHistoryRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const path = `users/${user.uid}/transfers/${record.code}`;
  try {
    const expiresMs = record.expiresAt
      ? new Date(record.expiresAt).getTime()
      : Date.now() + (record.mode === 'p2p' ? 24 * 3600 * 1000 : 7 * 24 * 3600 * 1000);
    await setDoc(doc(db, 'users', user.uid, 'transfers', record.code), {
      code: record.code,
      ownerUid: user.uid,
      headline: record.headline.slice(0, 180),
      fileCount: Math.max(1, record.fileCount),
      totalBytes: Math.max(0, record.totalBytes),
      billedGb: Math.max(1, record.billedGb),
      creditAppliedGb: Math.max(0, record.creditAppliedGb || 0),
      mode: record.mode,
      destination: record.destination.slice(0, 180),
      currency: record.currency,
      priceAmount: Math.max(0, record.priceAmount),
      priceFormatted: record.priceFormatted.slice(0, 32),
      paymentGateway: record.paymentGateway,
      paymentMethod: record.paymentMethod,
      payerRole: record.payerRole,
      paymentStatus: record.paymentStatus,
      ...(record.invoiceId ? { invoiceId: record.invoiceId.slice(0, 64) } : {}),
      status: record.status,
      shareUrl: record.shareUrl.slice(0, 240),
      expiresAt: Timestamp.fromMillis(expiresMs),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch {
      // Logged cleanly
    }
  }
}

export async function syncFirebaseInvoice(invoice: MonthlyInvoiceRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const path = `users/${user.uid}/invoices/${invoice.id}`;
  try {
    await setDoc(doc(db, 'users', user.uid, 'invoices', invoice.id), {
      id: invoice.id,
      userId: user.uid,
      month: invoice.month,
      currency: invoice.currency,
      gateway: invoice.gateway,
      transferCount: invoice.transferCount,
      totalGb: invoice.totalGb,
      amountDue: invoice.amountDue,
      status: invoice.status,
      issuedAt: Timestamp.fromMillis(new Date(invoice.issuedAt).getTime()),
      dueAt: Timestamp.fromMillis(new Date(invoice.dueAt).getTime()),
      ...(invoice.paidAt ? { paidAt: Timestamp.fromMillis(new Date(invoice.paidAt).getTime()) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch {
      // Logged cleanly
    }
  }
}

export async function syncFirebaseTwoFactorFlag(enabled: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const path = `users/${user.uid}`;
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      twoFactorEnabled: Boolean(enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } catch {
      // Best-effort sync
    }
  }
}

export async function syncFirebaseAdminPortal(admin: AuthAccount): Promise<void> {
  const user = auth.currentUser;
  if (!user || !admin.adminUniqueId || !admin.adminSlug || !admin.adminLoginUrl) return;
  const path = `adminPortals/${admin.uid}`;
  try {
    await setDoc(doc(db, 'adminPortals', admin.uid), {
      adminUid: admin.uid,
      adminUniqueId: admin.adminUniqueId,
      adminSlug: admin.adminSlug,
      loginUrl: admin.adminLoginUrl,
      username: admin.username,
      displayName: admin.displayName.slice(0, 80),
      status: admin.status,
      createdBySuperAdminUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch {
      // Best-effort sync
    }
  }
}

