import { LocationStrategy } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, Routes } from '@angular/router';
import { AppComponent } from './app/app.component';
import { HashBangLocationStrategy } from './app/core/page-location';
import { checkRelease, refreshRelease, releaseVersion } from './app/core/release';
import { questionsPageShown } from './app/core/site-pages.mjs';

const routes: Routes = [
    { path: 'search', loadComponent: () => import('./app/search/search.component').then(module => module.SearchComponent) },
    { path: 'surah', loadComponent: () => import('./app/reader/reader.component').then(module => module.ReaderComponent) },
    questionsPageShown
        ? { path: 'questions', loadComponent: () => import('./app/questions/questions.component').then(module => module.QuestionsComponent) }
        // An absolute redirect drops the question of an old link, which the search page would read as a search.
        : { path: 'questions', redirectTo: '/search' },
    { path: 'roots', loadComponent: () => import('./app/roots/roots.component').then(module => module.RootsComponent) },
    { path: 'statistics', loadComponent: () => import('./app/statistics/statistics.component').then(module => module.StatisticsComponent) },
    { path: 'search-features', loadComponent: () => import('./app/help/help.component').then(module => module.HelpComponent) },
    { path: '', pathMatch: 'full', redirectTo: 'search' },
    { path: '**', redirectTo: 'search' },
];

async function start(): Promise<void> {
    const latest = await checkRelease();
    if (latest && latest !== releaseVersion && new URL(window.location.href).searchParams.get('release') !== latest) {
        refreshRelease(latest);
        return;
    }
    await bootstrapApplication(AppComponent, {
        providers: [
            provideRouter(routes),
            provideZonelessChangeDetection(),
            provideHttpClient(),
            { provide: LocationStrategy, useClass: HashBangLocationStrategy },
        ],
    });
}

void start().catch(error => {
    console.error(error);
    const loading = document.getElementById('app-loading');
    if (loading) loading.textContent = 'تعذّر تحميل التطبيق. حاول تحديث الصفحة.';
});
