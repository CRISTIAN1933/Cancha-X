// Configuración compartida de CanchaX. Reemplazá ambos valores por los de tu proyecto.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { currentUser } from './firebase-config.js';
const SUPABASE_URL = 'https://ynilovbowxnrxqrluiaz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_GuaDpamc1FIXyapdVpfzwQ_njxJx9rJ';
export const supabaseConfigured = SUPABASE_URL.startsWith('https://') && !SUPABASE_URL.includes('cristianenriqueduarte@gmail.com\'s Project') && !!SUPABASE_ANON_KEY && !SUPABASE_ANON_KEY.includes('TU-PUBLISHABLE-KEY');
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    accessToken: async () => {
        const user = await currentUser();
        return user ? user.getIdToken() : null;
    }
});
