import { Component } from '@angular/core';
import { questionsPageShown } from '../core/site-pages.mjs';

@Component({
    selector: 'quran-help',
    standalone: true,
    templateUrl: './help.html',
})
export class HelpComponent {
    readonly questionsPageShown = questionsPageShown;
}
