"use strict";

const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");

const PROJECT_ID = "cancha-x";
const EXISTING_USERS_CUTOFF = Date.parse("2026-11-27T02:57:33.198Z");
const args = process.argv.slice(2);
const applyChanges = args.includes("--apply");
const confirmedProject = args.find(arg => arg.startsWith("--confirm-project="))?.split("=")[1];
const allowedArgs = new Set(["--apply", `--confirm-project=${PROJECT_ID}`]);

if (args.some(arg => !allowedArgs.has(arg))) {
    console.error(`Argumento no reconocido. Usá --apply --confirm-project=${PROJECT_ID} para aplicar.`);
    process.exit(2);
}
if (applyChanges && confirmedProject !== PROJECT_ID) {
    console.error(`Para aplicar cambios, confirmá el proyecto con --confirm-project=${PROJECT_ID}.`);
    process.exit(2);
}

async function listSnapshotUsers(auth) {
    const snapshot = [];
    let pageToken;
    do {
        const page = await auth.listUsers(1000, pageToken);
        snapshot.push(...page.users);
        pageToken = page.pageToken;
    } while (pageToken);
    return snapshot;
}

function isInScope(user) {
    if (!user.email) return false;
    const createdAt = Date.parse(user.metadata.creationTime);
    return Number.isFinite(createdAt) && createdAt <= EXISTING_USERS_CUTOFF;
}

async function main() {
    initializeApp({ projectId: PROJECT_ID });
    const auth = getAuth();
    const users = await listSnapshotUsers(auth);
    const eligible = users.filter(isInScope);
    const alreadyVerified = eligible.filter(user => user.emailVerified);
    const toVerify = eligible.filter(user => !user.emailVerified);
    const withoutEmail = users.filter(user => !user.email).length;
    const unknownCreationTime = users.filter(user =>
        user.email && !Number.isFinite(Date.parse(user.metadata.creationTime))
    ).length;

    console.log(`Proyecto: ${PROJECT_ID}`);
    console.log(`Corte fijo del lote: ${new Date(EXISTING_USERS_CUTOFF).toISOString()}`);
    console.log(`Usuarios del lote con correo: ${eligible.length}`);
    console.log(`Ya verificados (sin cambios): ${alreadyVerified.length}`);
    console.log(`Pendientes de marcar como verificados: ${toVerify.length}`);
    console.log(`Sin correo o con fecha de creación desconocida (omitidos): ${withoutEmail + unknownCreationTime}`);

    if (!applyChanges) {
        console.log("SIMULACIÓN: no se modificó ninguna cuenta. Revisá el resultado antes de ejecutar con --apply.");
        return;
    }

    let updated = 0;
    let failed = 0;
    for (let offset = 0; offset < toVerify.length; offset += 10) {
        const batch = toVerify.slice(offset, offset + 10);
        const results = await Promise.all(batch.map(async user => {
            try {
                await auth.updateUser(user.uid, { emailVerified: true });
                return true;
            } catch (error) {
                console.error(`No se pudo actualizar una cuenta (código ${error.code || "desconocido"}).`);
                return false;
            }
        }));
        updated += results.filter(Boolean).length;
        failed += results.length - results.filter(Boolean).length;
    }

    console.log(`Cuentas marcadas como verificadas: ${updated}`);
    console.log(`Fallos: ${failed}`);
    console.log("El alcance queda limitado al corte fijo; no incluye usuarios creados después.");
    if (failed) process.exitCode = 1;
}

main().catch(error => {
    console.error(`No se pudo completar la operación administrativa: ${error.code || error.message}`);
    process.exitCode = 1;
});
