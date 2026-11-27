# Worker de imágenes de CanchaX (Cloudflare R2)

El navegador no puede guardar claves de R2, así que sube las fotos a este Worker. El Worker:

1. Verifica el token de Firebase y exige que el correo esté confirmado.
2. Comprueba en Supabase (con la sesión del propio usuario) que el complejo o la cancha le pertenece.
3. Valida que sea JPG, PNG o WebP de hasta 5 MB y la guarda en el bucket `cancha` bajo `images/<uid>/...`.
4. Solo permite borrar objetos de su propio `images/<uid>/`.

Los datos de cada foto (clave del objeto, tipo, tamaño) quedan en la tabla `catalog_images` de Supabase.

## Puesta en marcha

1. Ejecutá `migracion-imagenes-supabase.sql` en Supabase (ya está incluido en `canchax-unificado-supabase.sql`).
2. Desde esta carpeta: `npx wrangler login` y luego `npx wrangler deploy`.
3. Copiá la URL que muestra (`https://cancha-x-imagenes.<tu-subdominio>.workers.dev`) en `IMAGE_API_URL`, dentro de `public/imagenes.js`.
4. Volvé a desplegar el sitio en Firebase Hosting.

Para exigir confirmación de correo en una base existente, ejecutá también
`migracion-correo-confirmado-supabase.sql` en Supabase antes de publicar la web.
Las cuentas anteriores que aún no confirmaron su dirección deberán hacerlo.

El Worker usa el binding `BUCKET` (bucket `cancha`), por lo que **no necesita** las claves S3 ni el token de API. No las pegues en ningún archivo.
Las lecturas usan la URL pública del bucket (`IMAGE_PUBLIC_URL` en `public/imagenes.js`). La URL `r2.dev` tiene límite de tasa; para producción conectá un dominio personalizado al bucket y actualizá esa constante.
Si cambiás el dominio de la web, agregalo en `ALLOWED_ORIGINS` de `wrangler.toml`.

## Comprobantes de pago

Ejecutá `migracion-pagos-reservas-manuales-supabase.sql` en una base ya actualizada o usá el SQL unificado para una instalación nueva. Volvé a desplegar este Worker y luego Firebase Hosting. La ruta `/receipt` valida la identidad y la reserva, y admite PDF, JPG, PNG y WebP de hasta 5 MB.

Por decisión del usuario, los comprobantes se guardan en el mismo bucket público `cancha`: cualquiera que obtenga la URL podrá acceder al archivo. Las políticas de Supabase solo restringen el acceso a los metadatos, no protegen el acceso directo a R2. Para mayor privacidad se necesita un bucket privado separado.

Un comprobante marca la reserva como pagada automáticamente y bloquea el cambio manual del estado. El propietario debe verificar la transferencia: Mercado Pago no notifica ni confirma transacciones a CanchaX.

## Limpieza automática de reservas

**Advertencia: elimina permanentemente el historial**, incluidos turnos manuales,
pendientes, confirmados y cancelados, sus mensajes y comprobantes. Se incluyen
todas las reservas antiguas que ya hayan vencido, no solo las nuevas. Antes de
habilitarla, evaluá las obligaciones de conservación y hacé un respaldo.

Una reserva vence a los 7 días (168 horas) de `ends_at`. El Worker consulta cada 15 minutos,
por lo que la eliminación no ocurre necesariamente en el segundo exacto. En lotes
de hasta 500 reservas por ejecución, una transacción SQL guarda las rutas de los
comprobantes en `booking_cleanup_queue` y borra la reserva; sus mensajes y
metadatos se eliminan por cascada. El Worker elimina los objetos de R2, incluidos
los que encuentre bajo el prefijo de esa reserva, y reintenta los fallos en
ejecuciones posteriores. Mantiene la cola al menos una hora para repetir el
barrido de posibles subidas en curso. No elimina perfiles, equipos, complejos,
canchas ni sus fotos.

Activación, por una persona administradora:

1. En Supabase hacé un respaldo y consultá cuántos registros se verán afectados:
   `select count(*) from public.bookings where ends_at <= now() - interval '168 hours';`
2. Ejecutá `public/migracion-limpieza-reservas-supabase.sql` en SQL Editor, o usá
   el SQL unificado para una instalación compatible. Aplicar el SQL solo prepara
   la cola; no borra reservas hasta que se ejecute el Worker programado.
3. Configurá el secreto **solo en Cloudflare**, desde `cloudflare-worker`:
   `npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY`. Pegá el valor cuando lo
   solicite de forma interactiva; nunca lo escribas en archivos, comandos,
   capturas ni el frontend. Debe ser la clave `service_role` del mismo proyecto
   Supabase configurado en el Worker. Es una credencial privilegiada.
4. Desplegá el Worker con `npx wrangler deploy` y publicá el sitio actualizado.
   El Cron de `wrangler.toml` activa la limpieza, incluso del historial vencido.
   Supervisá los logs del Worker: un error mantiene la cola para reintento.

Para suspender nuevas ejecuciones, quitá el Cron y volvé a desplegar el Worker;
los registros de la cola que quedaron pendientes requieren atención administrativa.
Si ya estaba activa la versión de 24 horas, suspendé primero el Cron, aplicá la
migración actualizada y desplegá el Worker nuevo antes de reactivarlo. Cambiar
el plazo no recupera datos eliminados ni cancela trabajos que ya estén en la cola:
revisalos antes de reanudar la limpieza.
La limpieza no elimina copias descargadas, cachés externas ni respaldos.

Prueba local del Worker con Node.js 20 o posterior: desde la raíz del proyecto
ejecutá `node --test cloudflare-worker\test\cleanup.test.cjs`. No accede a los
servicios reales.
