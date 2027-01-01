import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { RecitationPlayer } from './recitation-player';
import { RECITERS, REPEATS } from './recitation.mjs';

const REPEAT_LABELS: Record<string, string> = {
    1: 'بلا تكرار',
    2: 'كل آية مرتين',
    3: 'كل آية 3 مرات',
    5: 'كل آية 5 مرات',
    10: 'كل آية 10 مرات',
};

/** The buttons of the recitation, shown while there is one. */
@Component({
    selector: 'recitation-bar',
    standalone: true,
    templateUrl: './recitation-bar.component.html',
    styleUrl: './recitation-bar.component.css',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecitationBarComponent {
    readonly player = inject(RecitationPlayer);
    readonly reciters: { id: string; name: string }[] = RECITERS;
    readonly repeats: string[] = REPEATS;
    /** The visitor wants to see the ayah being recited. */
    readonly show = output<void>();

    repeatLabel(repeat: string): string {
        return REPEAT_LABELS[repeat] ?? 'تكرار ' + this.player.passage()!.name;
    }

    valueOf(event: Event): string {
        return (event.target as HTMLSelectElement).value;
    }
}
