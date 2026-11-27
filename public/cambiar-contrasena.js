import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from './firebase-config.js';

export function initializePasswordChange(user) {
    const form = document.querySelector('#passwordChangeForm');
    const message = document.querySelector('#passwordChangeMessage');
    const button = form.querySelector('button[type="submit"]');
    let saving = false;

    function show(text, type = 'error') {
        message.textContent = text;
        message.className = `message show ${type}`;
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving) return;
        const current = form.querySelector('#currentPassword').value;
        const password = form.querySelector('#newPassword').value;
        const repeat = form.querySelector('#repeatNewPassword').value;
        if (!user.email) {
            show('Esta cuenta no tiene un correo de acceso para verificar la contraseña.');
            return;
        }
        if (password.length < 8) {
            show('La nueva contraseña debe tener al menos 8 caracteres.');
            return;
        }
        if (password !== repeat) {
            show('Las nuevas contraseñas no coinciden.');
            return;
        }
        saving = true;
        button.disabled = true;
        try {
            const credential = EmailAuthProvider.credential(user.email, current);
            await reauthenticateWithCredential(user, credential);
            await updatePassword(user, password);
            form.reset();
            show('Contraseña actualizada correctamente.', 'success');
        } catch (error) {
            let detail;
            if (['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials'].includes(error.code)) {
                detail = 'La contraseña actual no es correcta.';
            } else if (error.code === 'auth/weak-password' || error.code === 'auth/password-does-not-meet-requirements') {
                detail = 'La nueva contraseña no cumple los requisitos de seguridad de Firebase.';
            } else if (error.code === 'auth/too-many-requests') {
                detail = 'Demasiados intentos. Esperá un momento y volvé a intentar.';
            } else {
                detail = error.message || 'No se pudo cambiar la contraseña.';
            }
            show(detail);
        } finally {
            saving = false;
            button.disabled = false;
        }
    });
}
