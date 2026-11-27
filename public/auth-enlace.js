export function obtenerCodigoDeAccion(modo) {
    const parametros = new URLSearchParams(location.search);
    const codigo = parametros.get('oobCode');
    if (parametros.get('mode') !== modo || !codigo) {
        throw new Error('Abrí esta página desde el enlace correspondiente recibido por correo.');
    }
    return codigo;
}
