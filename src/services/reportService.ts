import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { ReportStatus, UserReport } from '../types';
import { firestoreSetDoc, firestoreUpdateDoc, safeFirestoreWrite } from '../utils/firestoreGuard';
import { safeRemoveStorageKey } from '../utils/safeStorage';
import { sanitizeMultiLineInput, sanitizeSingleLineInput } from '../utils/sanitizeInput';

const LEGACY_REPORTS_KEY = 'aroos_user_reports_v1';
let sessionReportsMemory: UserReport[] = [];

// Purge any historical report records stored in localStorage
safeRemoveStorageKey(LEGACY_REPORTS_KEY);

function getSessionReports(): UserReport[] {
  return sessionReportsMemory;
}

function saveSessionReports(reports: UserReport[]): void {
  sessionReportsMemory = reports.slice(0, 200);
}

export async function submitUserReport(params: {
  reportedUserId: string;
  reportedUserName: string;
  reporterUserId: string;
  reporterUserName: string;
  source: 'chat' | 'storefront' | 'product';
  targetProductId?: string;
  targetProductName?: string;
  reason: string;
  details: string;
}): Promise<UserReport> {
  const nowIso = new Date().toISOString();
  const id = `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const entry: UserReport = {
    id,
    reportedUserId: sanitizeSingleLineInput(params.reportedUserId || 'unknown-user', 128) || 'unknown-user',
    reportedUserName: sanitizeSingleLineInput(params.reportedUserName || 'Pengguna AROOS', 100) || 'Pengguna AROOS',
    reporterUserId: sanitizeSingleLineInput(params.reporterUserId, 128),
    reporterUserName: sanitizeSingleLineInput(params.reporterUserName || 'Pengguna AROOS', 100) || 'Pengguna AROOS',
    source: params.source,
    reason: sanitizeSingleLineInput(params.reason, 160).trim(),
    details: sanitizeMultiLineInput(params.details || '', 1000).trim(),
    status: 'pending',
    createdAtIso: nowIso,
    ...(params.targetProductId
      ? { targetProductId: sanitizeSingleLineInput(params.targetProductId, 128) }
      : {}),
    ...(params.targetProductName
      ? { targetProductName: sanitizeSingleLineInput(params.targetProductName, 200) }
      : {}),
  };

  saveSessionReports([entry, ...getSessionReports()]);

  await safeFirestoreWrite(async () => {
    await firestoreSetDoc(doc(db, 'user_reports', entry.id), entry);
  });

  return entry;
}

export async function updateUserReportStatus(
  reportId: string,
  status: ReportStatus,
  adminNote?: string
): Promise<void> {
  const updates: Partial<UserReport> = {
    status,
    ...(adminNote !== undefined ? { adminNote: sanitizeSingleLineInput(adminNote, 400) } : {}),
    ...(status === 'resolved' ? { resolvedAt: new Date().toISOString() } : {}),
  };

  saveSessionReports(
    getSessionReports().map((r) => (r.id === reportId ? { ...r, ...updates } : r))
  );

  await safeFirestoreWrite(async () => {
    await firestoreUpdateDoc(doc(db, 'user_reports', reportId), updates);
  });
}

export function subscribeToUserReports(
  onUpdate: (reports: UserReport[]) => void
): () => void {
  const mergeAndEmit = (firestoreReports: UserReport[]) => {
    const map = new Map<string, UserReport>();
    getSessionReports().forEach((r) => {
      if (r && r.id) map.set(r.id, r);
    });
    firestoreReports.forEach((r) => {
      if (r && r.id) map.set(r.id, r);
    });
    const sorted = Array.from(map.values()).sort((a, b) =>
      (b.createdAtIso || b.id).localeCompare(a.createdAtIso || a.id)
    );
    saveSessionReports(sorted);
    onUpdate(sorted);
  };

  try {
    return onSnapshot(
      query(collection(db, 'user_reports'), limit(200)),
      (snapshot) => {
        const list: UserReport[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as UserReport;
          list.push({ ...data, id: docSnap.id });
        });
        mergeAndEmit(list);
      },
      () => {
        mergeAndEmit([]);
      }
    );
  } catch {
    mergeAndEmit([]);
    return () => {};
  }
}
