'use client';
import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  updateProfile,
  sendPasswordResetEmail,
} from 'firebase/auth';
import { doc, setDoc, getDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { getApiUrl } from '@/lib/api';
import { isAdminEmail } from '@/lib/adminAuth';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (
    email: string,
    password: string,
    name: string,
    phone: string,
    referredBy?: string,
    dob?: string
  ) => Promise<any>;
  resetPassword: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  login: async () => {},
  signup: async () => {},
  resetPassword: async () => {},
  logout: async () => {},
});

export const useAuth = () => useContext(AuthContext);

// Call the server API to atomically claim due gift cards securely using Admin SDK
const checkAndApplyDueGifts = async (uid: string, email: string) => {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    const url = getApiUrl('/api/claim-gift-cards');
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: uid, email }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
  } catch (err) {
    // Non-blocking background check
    console.warn('Gift card auto-check note:', err);
  }
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setLoading(false);

      if (firebaseUser?.email && !isAdminEmail(firebaseUser.email)) {
        // Fire-and-forget in background, never block auth initialization
        checkAndApplyDueGifts(firebaseUser.uid, firebaseUser.email).catch(() => {});
      }
    });
    return () => unsubscribe();
  }, []);

  const login = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  };

  const signup = async (
    email: string,
    password: string,
    name: string,
    phone: string,
    referredBy?: string,
    dob?: string
  ) => {
    const normalizedEmail = email.trim().toLowerCase();
    let credential;
    try {
      credential = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
    } catch (err: any) {
      if (err?.code !== 'auth/email-already-in-use' && err?.code !== 'auth/weak-password') {
        console.warn('createUserWithEmailAndPassword failed:', err?.code || err);
      }
      throw err;
    }

    try {
      await updateProfile(credential.user, { displayName: name });
    } catch (err: any) {
      console.error('updateProfile failed:', err);
      throw err;
    }

    try {
      const generatedCode = Math.random().toString(36).substring(2, 8).toUpperCase();

      await setDoc(doc(db, 'users', credential.user.uid), {
        name: name.trim(),
        email: normalizedEmail,
        phone,
        dob: dob || null,
        referralCode: generatedCode,
        referredBy: referredBy?.trim() || null,
        walletBalance: 0,
        createdAt: serverTimestamp(),
      });

      // Automatically run checking for any due gift cards for this newly registered user
      if (!isAdminEmail(email)) {
        checkAndApplyDueGifts(credential.user.uid, email).catch(() => {});
      }
    } catch (err: any) {
      console.error('setDoc /users/ failed:', err);
      throw err;
    }

    return credential;
  };

  const resetPassword = async (email: string) => {
    const cleanEmail = email.trim();
    try {
      const continueUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/reset-password`
          : 'https://domeal.co.uk/reset-password';
      await sendPasswordResetEmail(auth, cleanEmail, {
        url: continueUrl,
        handleCodeInApp: false,
      });
    } catch (err: any) {
      // If continue URL domain isn't authorized in Firebase yet, fall back to standard Firebase reset email
      if (
        err?.code === 'auth/unauthorized-continue-uri' ||
        err?.code === 'auth/invalid-continue-uri'
      ) {
        await sendPasswordResetEmail(auth, cleanEmail);
      } else {
        throw err;
      }
    }
  };

  const logout = async () => {
    await signOut(auth);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, signup, resetPassword, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
