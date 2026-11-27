# Operaciones administrativas de Firebase Auth

## Confirmar las cuentas existentes una sola vez

`scripts/verify-existing-users-once.js` permite marcar como verificado el correo de los usuarios con correo que ya existían en el proyecto `cancha-x` al corte fijo `2026-11-27T02:57:33.198Z`.

**Advertencia:** al aplicar la operación, Firebase considerará verificados incluso los correos que sus titulares nunca confirmaron. Esto omite la comprobación de propiedad de esas direcciones. Usalo solo si aceptás ese riesgo y tenés autorización para administrar el proyecto.

El script no se ejecuta al desplegar Functions y no afecta a usuarios creados después del corte. Primero enumera todas las páginas y muestra solo cantidades, sin imprimir correos ni UID. Si se ejecuta otra vez, omite a quienes ya están verificados; el corte fijo impide que incorpore cuentas nuevas.

Se requiere Firebase Admin SDK y credenciales administrativas de Application Default Credentials. No guardes una clave privada en el repositorio.

### Opción recomendada: Google Cloud CLI

Instalá Google Cloud CLI desde https://cloud.google.com/sdk/docs/install y abrí una terminal nueva. Después, desde `E:\Canchas`, ejecutá:

```text
gcloud auth application-default login
npm --prefix functions run verify-existing-users:dry-run
npm --prefix functions run verify-existing-users:apply
```

`gcloud` no viene incluido con Node.js; si la terminal dice que no se reconoce, instalá Google Cloud CLI y abrí una terminal nueva. La cuenta de Google autenticada debe tener permisos administrativos de Firebase Authentication en `cancha-x`.

También podés entrar primero a la carpeta `functions` con `cd /d E:\Canchas\functions` en CMD (o `Set-Location E:\Canchas\functions` en PowerShell) y ejecutar allí `npm run verify-existing-users:dry-run` y `npm run verify-existing-users:apply`.

### Alternativa: credencial de Firebase Admin

Si no querés instalar Google Cloud CLI, configurá `GOOGLE_APPLICATION_CREDENTIALS` con la ruta de un archivo de cuenta de servicio de Firebase Admin que tenga permisos para administrar Firebase Authentication. En CMD:

```text
set GOOGLE_APPLICATION_CREDENTIALS=C:\ruta-segura\cuenta-servicio.json
cd /d E:\Canchas
npm --prefix functions run verify-existing-users:dry-run
npm --prefix functions run verify-existing-users:apply
```

En PowerShell, reemplazá `set` por `$env:GOOGLE_APPLICATION_CREDENTIALS="C:\ruta-segura\cuenta-servicio.json"`. Guardá el archivo fuera del proyecto, no lo compartas ni lo subas a GitHub.

La orden `dry-run` solo consulta y muestra cantidades. Revisá el resultado antes de ejecutar `apply`, que modifica Firebase Authentication. Las sesiones ya abiertas deben renovar su token o volver a iniciar sesión para recibir el claim `email_verified` actualizado.
