import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, googleProvider } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import type { ArbiterRecord, UserProfile } from '../types/chessArbiter';

const BOOTSTRAP_ADMIN_EMAIL = 'machadoapoena@gmail.com';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  profileLoading: boolean;
  profileError: string | null;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const syncUserProfile = useCallback(async (firebaseUser: User) => {
    if (!firebaseUser.emailVerified) {
      setProfile(null);
      setProfileLoading(false);
      return;
    }

    setProfileLoading(true);
    setProfileError(null);

    const uid = firebaseUser.uid;
    const normalizedEmail = (firebaseUser.email || '').trim().toLowerCase();
    const userDocRef = doc(db, 'users', uid);

    try {
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        setProfile(snap.data() as UserProfile);
        setProfileLoading(false);
        return;
      }

      // 1. Check if bootstrapped admin
      if (normalizedEmail === BOOTSTRAP_ADMIN_EMAIL) {
        const displayName = (firebaseUser.displayName || 'Administrador Principal').slice(0, 120);
        const newAdminProfile = {
          uid,
          email: normalizedEmail,
          displayName,
          role: 'ADMINISTRADOR' as const,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userDocRef, newAdminProfile);
        setProfile({ ...newAdminProfile });
        setProfileLoading(false);
        return;
      }

      // 2. Check if pre-registered by an Administrator in /arbiters
      const arbitersQuery = query(
        collection(db, 'arbiters'),
        where('email', '==', normalizedEmail),
        limit(1),
      );
      const arbiterSnap = await getDocs(arbitersQuery);

      if (!arbiterSnap.empty) {
        const arbiterDoc = arbiterSnap.docs[0];
        const arbiterData = arbiterDoc.data() as ArbiterRecord;
        const linkedProfile = {
          uid,
          email: normalizedEmail,
          displayName: (arbiterData.fullName || firebaseUser.displayName || normalizedEmail).slice(0, 120),
          role: arbiterData.role,
          arbiterId: arbiterDoc.id,
          ...(arbiterData.fideId ? { fideId: arbiterData.fideId } : {}),
          ...(arbiterData.title ? { title: arbiterData.title } : {}),
          ...(arbiterData.federation ? { federation: arbiterData.federation } : {}),
          ...(arbiterData.phone ? { phone: arbiterData.phone } : {}),
          active: arbiterData.active,
          canAccessAllBoards:
            arbiterData.role === 'ARBITRO_AUXILIAR'
              ? Boolean(arbiterData.canAccessAllBoards)
              : false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        await setDoc(userDocRef, linkedProfile);
        await updateDoc(doc(db, 'arbiters', arbiterDoc.id), {
          linkedUid: uid,
          updatedAt: serverTimestamp(),
        });

        setProfile(linkedProfile);
        setProfileLoading(false);
        return;
      }

      // 3. Uninvited user: register inactive placeholder awaiting admin approval
      const pendingProfile = {
        uid,
        email: normalizedEmail,
        displayName: (firebaseUser.displayName || normalizedEmail.split('@')[0] || 'Usuário').slice(0, 120),
        role: 'ARBITRO_AUXILIAR' as const,
        active: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userDocRef, pendingProfile);
      setProfile(pendingProfile);
      setProfileLoading(false);
    } catch (error) {
      setProfileLoading(false);
      try {
        handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
      } catch (wrapped) {
        setProfileError(
          wrapped instanceof Error ? wrapped.message : 'Falha ao carregar o perfil de acesso.',
        );
      }
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        void syncUserProfile(firebaseUser);
      } else {
        setProfile(null);
        setProfileLoading(false);
        setProfileError(null);
      }
    });
    return unsubscribe;
  }, [syncUserProfile]);

  useEffect(() => {
    if (!user || !user.emailVerified || !profile?.uid || profile.uid !== user.uid) {
      return;
    }

    const userDocRef = doc(db, 'users', user.uid);
    const unsubscribe = onSnapshot(
      userDocRef,
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        }
      },
      () => {
        // Keep current profile state on transient listener issues
      },
    );

    return unsubscribe;
  }, [user, profile?.uid]);

  const signInWithEmail = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  };

  const signInWithGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const sendPasswordReset = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const resendVerification = async () => {
    if (auth.currentUser) {
      await sendEmailVerification(auth.currentUser);
    }
  };

  const refreshVerification = async () => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    const refreshed = auth.currentUser;
    setUser(refreshed);
    if (refreshed.emailVerified) {
      await syncUserProfile(refreshed);
      return true;
    }
    return false;
  };

  const logout = async () => {
    await signOut(auth);
    setProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        profileLoading,
        profileError,
        signInWithEmail,
        signInWithGoogle,
        sendPasswordReset,
        resendVerification,
        refreshVerification,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
