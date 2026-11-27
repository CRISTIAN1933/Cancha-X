const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");

const uid = process.argv[2];

if (!uid) {
    console.error("Uso: node functions/scripts/set-supabase-role.js <FIREBASE_UID>");
    process.exit(1);
}

initializeApp({
    credential: applicationDefault(),
    projectId: "cancha-x",
});

async function assignRole() {
    const auth = getAuth();
    const user = await auth.getUser(uid);
    await auth.setCustomUserClaims(uid, {
        ...(user.customClaims || {}),
        role: "authenticated",
    });
    console.log(`Claim role=authenticated asignado a ${uid}.`);
}

assignRole().catch((error) => {
    console.error("No se pudo asignar el claim:", error.message);
    process.exitCode = 1;
});
