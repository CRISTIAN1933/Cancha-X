const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { logger } = require("firebase-functions");
const { onUserCreated } = require("firebase-functions/v2/identity");

initializeApp();

exports.assignSupabaseRole = onUserCreated(
    { region: "us-central1" },
    async (event) => {
        const uid = event.data.uid;
        const auth = getAuth();
        const user = await auth.getUser(uid);
        const claims = user.customClaims || {};

        if (claims.role === "authenticated") return;

        await auth.setCustomUserClaims(uid, {
            ...claims,
            role: "authenticated",
        });

        logger.info("Assigned Supabase authenticated role to Firebase user.", { uid });
    },
);
