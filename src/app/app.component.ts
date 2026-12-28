import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { checkRelease, refreshRelease, releaseVersion } from './core/release';
import { questionsPageShown } from './core/site-pages.mjs';

@Component({
    selector: 'quran-app',
    standalone: true,
    imports: [RouterOutlet],
    template: `
        <header>
            <nav id="main-menu">
                <ul>
                    <li><a href="#!/surah">تصفح القرآن الكريم</a></li>
                    <li><a href="#!/search">البحث في القرآن</a></li>
                    @if (questionsPageShown) {
                        <li><a href="#!/questions">أسئلة من القرآن</a></li>
                    }
                    <li><a href="#!/roots">البحث بالجذر</a></li>
                    <li><a href="#!/statistics">إحصاءات السور</a></li>
                    <li><a href="#!/search-features">مميزات البحث</a></li>
                </ul>
            </nav>
        </header>
        @if (availableRelease(); as build) {
            <div class="update-notice" role="status">
                يتوفر تحديث للتطبيق. نفّذ البحث بعد تعديل الأجزاء وانسخ رابطه قبل تحميل التحديث.
                <button type="button" (click)="refreshApp(build)">تحميل التحديث</button>
            </div>
        }
        <router-outlet />
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
    readonly availableRelease = signal<string | null>(null);
    readonly refreshApp = refreshRelease;
    readonly questionsPageShown = questionsPageShown;

    constructor() {
        const destroy = inject(DestroyRef);
        const check = async () => {
            const build = await checkRelease();
            if (build && build !== releaseVersion && !destroy.destroyed) this.availableRelease.set(build);
        };
        const visibility = () => { if (!document.hidden) void check(); };
        const interval = window.setInterval(check, 300000);
        document.addEventListener('visibilitychange', visibility);
        destroy.onDestroy(() => {
            window.clearInterval(interval);
            document.removeEventListener('visibilitychange', visibility);
        });
        void check();
    }
}
