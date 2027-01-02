import { isSafeURL } from '../core/security.js';

const MANAGED_ATTRIBUTE = 'data-onekit-head';
function escapeHtml(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function normalizeKeywords(keywords) {
    if (keywords === undefined)
        return undefined;
    return typeof keywords === 'string' ? keywords : keywords.join(', ');
}
function renderMeta(attribute, key, value) {
    return `<meta ${attribute}="${escapeHtml(key)}" content="${escapeHtml(value)}">`;
}
function renderLink(rel, href) {
    return `<link rel="${escapeHtml(rel)}" href="${escapeHtml(href)}">`;
}
/** Render metadata into deterministic, escaped HTML suitable for an SSR head slot. */
function renderHead(metadata) {
    const tags = [];
    if (metadata.title)
        tags.push(`<title>${escapeHtml(metadata.title)}</title>`);
    if (metadata.description)
        tags.push(renderMeta('name', 'description', metadata.description));
    const keywords = normalizeKeywords(metadata.keywords);
    if (keywords)
        tags.push(renderMeta('name', 'keywords', keywords));
    if (metadata.robots)
        tags.push(renderMeta('name', 'robots', metadata.robots));
    if (metadata.canonical && isSafeURL(metadata.canonical))
        tags.push(renderLink('canonical', metadata.canonical));
    Object.entries(metadata.openGraph ?? {}).forEach(([key, value]) => tags.push(renderMeta('property', `og:${key}`, value)));
    Object.entries(metadata.twitter ?? {}).forEach(([key, value]) => tags.push(renderMeta('name', `twitter:${key}`, value)));
    return tags.join('');
}
function removeManagedNodes(target) {
    target.head.querySelectorAll(`[${MANAGED_ATTRIBUTE}]`).forEach(node => node.remove());
}
/** Apply metadata to a browser document, replacing only nodes owned by this manager. */
function applyHead(metadata, target = document) {
    removeManagedNodes(target);
    const template = target.createElement('template');
    template.innerHTML = renderHead(metadata);
    Array.from(template.content.childNodes).forEach(node => {
        if (node.nodeType !== Node.ELEMENT_NODE)
            return;
        node.setAttribute(MANAGED_ATTRIBUTE, 'true');
        target.head.appendChild(node);
    });
}
function createHeadManager(initial = {}) {
    let metadata = { ...initial };
    let mountedDocument;
    const manager = {
        get: () => ({
            ...metadata,
            openGraph: metadata.openGraph ? { ...metadata.openGraph } : undefined,
            twitter: metadata.twitter ? { ...metadata.twitter } : undefined,
        }),
        set(next) {
            metadata = {
                ...next,
                openGraph: next.openGraph ? { ...next.openGraph } : undefined,
                twitter: next.twitter ? { ...next.twitter } : undefined,
            };
            if (mountedDocument)
                applyHead(metadata, mountedDocument);
        },
        update(next) {
            manager.set({
                ...metadata,
                ...next,
                openGraph: { ...metadata.openGraph, ...next.openGraph },
                twitter: { ...metadata.twitter, ...next.twitter },
            });
        },
        render: () => renderHead(metadata),
        mount(target = document) {
            mountedDocument = target;
            applyHead(metadata, target);
        },
        clear() {
            metadata = {};
            if (mountedDocument)
                removeManagedNodes(mountedDocument);
        },
        dispose() {
            if (mountedDocument)
                removeManagedNodes(mountedDocument);
            mountedDocument = undefined;
            metadata = {};
        },
    };
    return manager;
}

export { applyHead, createHeadManager, renderHead };
//# sourceMappingURL=head.js.map
