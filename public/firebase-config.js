import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
    getAuth, onAuthStateChanged, onIdTokenChanged, createUserWithEmailAndPassword,
    signInWithEmailAndPassword, signOut, updateProfile, sendEmailVerification,
    sendPasswordResetEmail, applyActionCode, verifyPasswordResetCode,
    confirmPasswordReset, EmailAuthProvider, reauthenticateWithCredential, updatePassword
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';

const app = initializeApp({
    apiKey: 'AIzaSyCPK_5yxQMqzHXWyiWD69QdZ6jKO21_uyQ',
    authDomain: 'cancha-x.firebaseapp.com',
    projectId: 'cancha-x',
    storageBucket: 'cancha-x.firebasestorage.app',
    messagingSenderId: '772453121339',
    appId: '1:772453121339:web:d2851085a3e1ed3db84b1e'
});

export const firebaseAuth = getAuth(app);
firebaseAuth.languageCode = 'es';
export const authReady = new Promise((resolve, reject) => {
    const unsubscribe = onAuthStateChanged(firebaseAuth, () => {
        unsubscribe();
        resolve();
    }, reject);
});

export async function currentUser() {
    await authReady;
    return firebaseAuth.currentUser;
}

export async function refreshEmailVerification(user) {
    await user.reload();
    if (!user.emailVerified) return false;
    await user.getIdToken(true);
    return true;
}

export {
    createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
    updateProfile, sendEmailVerification, sendPasswordResetEmail,
    applyActionCode, verifyPasswordResetCode, confirmPasswordReset, onIdTokenChanged,
    EmailAuthProvider, reauthenticateWithCredential, updatePassword
};
