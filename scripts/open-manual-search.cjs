// The checks of the parts editor open it on every page; it starts closed below the search box.
module.exports = (page) => page.addInitScript(() => {
    new MutationObserver(() => {
        const manual = document.querySelector('.manual-search:not([data-opened])');
        if (!manual) return;
        manual.dataset.opened = '';
        manual.open = true;
    }).observe(document, { childList: true, subtree: true });
});
