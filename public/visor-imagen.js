export function initializeImageViewer() {
    const dialog = document.createElement('dialog');
    dialog.className = 'image-viewer';
    dialog.setAttribute('aria-label', 'Vista ampliada de la imagen');
    dialog.innerHTML = '<button type="button" class="image-viewer-close" aria-label="Cerrar imagen">×</button><img alt="">';
    document.body.appendChild(dialog);
    const image = dialog.querySelector('img');
    let previousFocus;
    function open(target) {
        previousFocus = target;
        image.src = target.currentSrc || target.src;
        image.alt = target.alt || 'Imagen ampliada';
        dialog.showModal();
        dialog.querySelector('button').focus();
    }
    document.addEventListener('click', event => {
        const target = event.target.closest('img[data-view-image]');
        if (!target) return;
        event.stopPropagation();
        open(target);
    });
    document.addEventListener('keydown', event => {
        const target = event.target.closest('img[data-view-image]');
        if (target && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            event.stopPropagation();
            open(target);
        }
    });
    dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
    dialog.querySelector('button').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { image.removeAttribute('src'); previousFocus?.focus(); });
}
