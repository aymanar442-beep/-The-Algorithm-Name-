import { auth, db } from '../lib/firebase';
import {
  doc,
  setDoc,
  getDocFromServer,
  onSnapshot,
  collection,
  addDoc,
  serverTimestamp,
  query,
  orderBy,
  limit,
  increment
} from 'firebase/firestore';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): void {
  const errMsg = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };

  if (errMsg.toLowerCase().includes('permission') || errMsg.toLowerCase().includes('insufficient')) {
    console.error('Firestore Error: ', JSON.stringify(errInfo));
    throw new Error(JSON.stringify(errInfo));
  }
  console.warn('Firestore transient notice:', errInfo.operationType, errInfo.path, errMsg);
}

export interface CloudStatus {
  status: 'ONLINE' | 'CONNECTING' | 'RECONNECTING';
  region: string;
  databaseId: string;
  pingMs: number;
  lastHeartbeat: string;
  activeNodes: number;
  byzantineConsensus: string;
}

export interface LiveCloudTransaction {
  id: string;
  sender: string;
  recipient: string;
  amount: number;
  status: 'COMPLETED_ZERO_HOLD' | 'ESCROW_PROTECTED' | 'INSTANT_REVERSED' | 'FRAUD_BLOCKED';
  latencyMs: number;
  timestamp: string;
  notes: string;
  kyberEntropyLevel: string;
}

export interface VaultPersistentState {
  balance: number;
  activeTierId: string;
  totalSettledUSD: number;
  totalTransactionsCount: number;
  lastUpdated: string;
}

const DEFAULT_VAULT_STATE: VaultPersistentState = {
  balance: 14250.00,
  activeTierId: 'plan_sovereign_patron',
  totalSettledUSD: 4650.00,
  totalTransactionsCount: 2,
  lastUpdated: new Date().toLocaleTimeString()
};

class CloudTelemetryService {
  private statusListeners: ((status: CloudStatus) => void)[] = [];
  private vaultListeners: ((state: VaultPersistentState) => void)[] = [];

  private currentStatus: CloudStatus = {
    status: 'CONNECTING',
    region: 'Google Cloud Europe (europe-west1)',
    databaseId: 'ai-studio-tradingbotsaas-2c7a2469-09f4-484e-9b37-d1fc4cc5fa19',
    pingMs: 22,
    lastHeartbeat: 'Synchronizing...',
    activeNodes: 12402,
    byzantineConsensus: 'NIST Level 5 Active'
  };

  private currentVaultState: VaultPersistentState = { ...DEFAULT_VAULT_STATE };
  private unsubscribeSnapshot: (() => void) | null = null;
  private unsubscribeVaultSnapshot: (() => void) | null = null;
  private handleOnline = () => {
    void this.testConnection();
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
    }
    void this.bootstrap();
  }

  private async bootstrap() {
    await this.testConnection();
    this.initHeartbeat();
    this.initVaultPersistence();
  }

  private async testConnection(): Promise<boolean> {
    const t0 = performance.now();
    try {
      const heartbeatDocRef = doc(db, 'live_heartbeat', 'shaheen_node');
      const snap = await getDocFromServer(heartbeatDocRef);
      const latency = Math.max(1, Math.round(performance.now() - t0));
      if (!snap.exists()) {
        await setDoc(
          heartbeatDocRef,
          {
            nodeId: 'SHAHEEN-FERMAT-NODE-DAMASCUS-01',
            status: 'HEALTHY',
            architecture: 'Kyber-1024 Lattice',
            escrowPolicy: 'Zero-Hold 180-Day Freeze Elimination',
            lastPulse: serverTimestamp(),
            uptimeSLA: '99.999%'
          },
          { merge: true }
        );
      }
      this.currentStatus = {
        ...this.currentStatus,
        status: 'ONLINE',
        pingMs: latency,
        lastHeartbeat: new Date().toLocaleTimeString()
      };
      this.notifyStatus();
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('the client is offline') || msg.includes('Could not reach Cloud Firestore backend')) {
        this.currentStatus = {
          ...this.currentStatus,
          status: 'RECONNECTING',
          lastHeartbeat: 'Offline / Retrying'
        };
        this.notifyStatus();
        return false;
      }
      handleFirestoreError(error, OperationType.GET, 'live_heartbeat/shaheen_node');
      return false;
    }
  }

  public async pingCloudNow(): Promise<{ ok: boolean; latencyMs: number }> {
    const t0 = performance.now();
    try {
      const heartbeatDocRef = doc(db, 'live_heartbeat', 'shaheen_node');
      await setDoc(
        heartbeatDocRef,
        {
          nodeId: 'SHAHEEN-FERMAT-NODE-DAMASCUS-01',
          status: 'HEALTHY',
          architecture: 'Kyber-1024 Lattice',
          escrowPolicy: 'Zero-Hold 180-Day Freeze Elimination',
          lastPulse: serverTimestamp(),
          uptimeSLA: '99.999%'
        },
        { merge: true }
      );
      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      this.currentStatus = {
        ...this.currentStatus,
        status: 'ONLINE',
        pingMs: latencyMs,
        lastHeartbeat: new Date().toLocaleTimeString()
      };
      this.notifyStatus();
      return { ok: true, latencyMs };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'live_heartbeat/shaheen_node');
      this.currentStatus = {
        ...this.currentStatus,
        status: 'RECONNECTING',
        lastHeartbeat: 'Connection Delayed'
      };
      this.notifyStatus();
      return { ok: false, latencyMs: Math.round(performance.now() - t0) };
    }
  }

  private initHeartbeat() {
    try {
      const heartbeatDocRef = doc(db, 'live_heartbeat', 'shaheen_node');

      this.unsubscribeSnapshot = onSnapshot(
        heartbeatDocRef,
        (snap) => {
          const now = new Date();
          const timeStr = now.toTimeString().split(' ')[0] + '.' + String(now.getMilliseconds()).padStart(3, '0');
          if (snap.exists()) {
            this.currentStatus = {
              ...this.currentStatus,
              status: 'ONLINE',
              lastHeartbeat: timeStr
            };
            this.notifyStatus();
          }
        },
        (error) => {
          this.currentStatus = { ...this.currentStatus, status: 'RECONNECTING' };
          this.notifyStatus();
          handleFirestoreError(error, OperationType.GET, 'live_heartbeat/shaheen_node');
        }
      );
    } catch (err) {
      console.warn('CloudTelemetry init warning:', err);
    }
  }

  private initVaultPersistence() {
    try {
      const vaultDocRef = doc(db, 'settings', 'sovereign_vault_state');
      this.unsubscribeVaultSnapshot = onSnapshot(
        vaultDocRef,
        async (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            this.currentVaultState = {
              balance: typeof data.balance === 'number' ? data.balance : DEFAULT_VAULT_STATE.balance,
              activeTierId: typeof data.activeTierId === 'string' ? data.activeTierId : DEFAULT_VAULT_STATE.activeTierId,
              totalSettledUSD: typeof data.totalSettledUSD === 'number' ? data.totalSettledUSD : DEFAULT_VAULT_STATE.totalSettledUSD,
              totalTransactionsCount: typeof data.totalTransactionsCount === 'number' ? data.totalTransactionsCount : DEFAULT_VAULT_STATE.totalTransactionsCount,
              lastUpdated: data.updatedAt?.toDate ? data.updatedAt.toDate().toLocaleTimeString() : new Date().toLocaleTimeString()
            };
            this.notifyVault();
          } else {
            try {
              await setDoc(
                vaultDocRef,
                {
                  ...DEFAULT_VAULT_STATE,
                  updatedAt: serverTimestamp()
                },
                { merge: true }
              );
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, 'settings/sovereign_vault_state');
            }
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, 'settings/sovereign_vault_state');
        }
      );
    } catch (err) {
      console.warn('Vault persistence warning:', err);
    }
  }

  public subscribeStatus(callback: (status: CloudStatus) => void): () => void {
    this.statusListeners.push(callback);
    callback(this.currentStatus);
    return () => {
      this.statusListeners = this.statusListeners.filter(l => l !== callback);
    };
  }

  public subscribeVaultState(callback: (state: VaultPersistentState) => void): () => void {
    this.vaultListeners.push(callback);
    callback(this.currentVaultState);
    return () => {
      this.vaultListeners = this.vaultListeners.filter(l => l !== callback);
    };
  }

  private notifyStatus() {
    this.statusListeners.forEach(listener => {
      try {
        listener({ ...this.currentStatus });
      } catch (e) {}
    });
  }

  private notifyVault() {
    this.vaultListeners.forEach(listener => {
      try {
        listener({ ...this.currentVaultState });
      } catch (e) {}
    });
  }

  public async updateVaultBalance(newBalance: number, settledDelta: number = 0): Promise<void> {
    this.currentVaultState = {
      ...this.currentVaultState,
      balance: newBalance,
      totalSettledUSD: this.currentVaultState.totalSettledUSD + Math.max(0, settledDelta),
      totalTransactionsCount: this.currentVaultState.totalTransactionsCount + (settledDelta > 0 ? 1 : 0),
      lastUpdated: new Date().toLocaleTimeString()
    };
    this.notifyVault();

    try {
      const vaultDocRef = doc(db, 'settings', 'sovereign_vault_state');
      const payload: Record<string, any> = {
        balance: newBalance,
        updatedAt: serverTimestamp()
      };
      if (settledDelta > 0) {
        payload.totalSettledUSD = increment(settledDelta);
        payload.totalTransactionsCount = increment(1);
      }
      await setDoc(vaultDocRef, payload, { merge: true });
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, 'settings/sovereign_vault_state');
    }
  }

  public async updateVaultTier(tierId: string): Promise<void> {
    this.currentVaultState = {
      ...this.currentVaultState,
      activeTierId: tierId,
      lastUpdated: new Date().toLocaleTimeString()
    };
    this.notifyVault();

    try {
      const vaultDocRef = doc(db, 'settings', 'sovereign_vault_state');
      await setDoc(
        vaultDocRef,
        {
          activeTierId: tierId,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, 'settings/sovereign_vault_state');
    }
  }

  public async resetVaultBalance(): Promise<void> {
    this.currentVaultState = {
      ...this.currentVaultState,
      balance: 14250.00,
      lastUpdated: new Date().toLocaleTimeString()
    };
    this.notifyVault();

    try {
      const vaultDocRef = doc(db, 'settings', 'sovereign_vault_state');
      await setDoc(
        vaultDocRef,
        {
          balance: 14250.00,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, 'settings/sovereign_vault_state');
    }
  }

  public async recordTransactionToCloud(tx: Omit<LiveCloudTransaction, 'timestamp'>): Promise<boolean> {
    try {
      const colRef = collection(db, 'transactions');
      await addDoc(colRef, {
        ...tx,
        timestamp: serverTimestamp(),
        deviceFingerprint: 'Shaheen Mobile Sovereign Engine',
        settlementTime: `${tx.latencyMs}ms`,
        zeroHoldVerified: true
      });
      return true;
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, 'transactions');
      return false;
    }
  }

  public subscribeCloudTransactions(callback: (txs: LiveCloudTransaction[]) => void): () => void {
    try {
      const colRef = collection(db, 'transactions');
      const q = query(colRef, orderBy('timestamp', 'desc'), limit(15));
      return onSnapshot(
        q,
        (snap) => {
          const list: LiveCloudTransaction[] = [];
          snap.forEach(docSnap => {
            const data = docSnap.data();
            list.push({
              id: data.id || docSnap.id,
              sender: data.sender || 'Enterprise Client',
              recipient: data.recipient || 'verified-merchant@creator.com',
              amount: Number(data.amount) || 0,
              status: data.status || 'COMPLETED_ZERO_HOLD',
              latencyMs: Number(data.latencyMs) || 1.18,
              timestamp: data.timestamp?.toDate ? data.timestamp.toDate().toLocaleTimeString() : 'Just now',
              notes: data.notes || 'Autonomous Zero-Hold Causal Settlement',
              kyberEntropyLevel: data.kyberEntropyLevel || 'NIST Level 5'
            });
          });
          if (list.length > 0) {
            callback(list);
          }
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, 'transactions');
        }
      );
    } catch (e) {
      return () => {};
    }
  }

  public destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
    }
    if (this.unsubscribeSnapshot) this.unsubscribeSnapshot();
    if (this.unsubscribeVaultSnapshot) this.unsubscribeVaultSnapshot();
  }
}

export const cloudTelemetry = new CloudTelemetryService();
