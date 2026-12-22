// Older cached documents still request this file after the Angular migration.
(async function () {
    try {
        const response = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
        const { build } = await response.json();
        if (!response.ok || !/^[a-f0-9]{12}$/.test(build)) return;
        const url = new URL(window.location.href);
        if (url.searchParams.get('release') === build) return;
        url.searchParams.set('release', build);
        window.location.replace(url.href);
    } catch {
        const loading = document.getElementById('app-loading');
        if (loading) loading.textContent = 'تعذّر تحميل التحديث. حاول تحديث الصفحة.';
    }
})();
