import { DOCUMENT } from '@angular/common';
import { Directive, ElementRef, inject } from '@angular/core';
import { numberText } from './numerals.mjs';

/**
 * Browsers silently drop digits of other scripts from number fields. Replace them while they
 * are being entered; the field, its limits and its validation stay the same.
 */
@Directive({
    selector: 'input[type=number]',
    host: {
        '(beforeinput)': 'beforeInput($event)',
        '(compositionstart)': 'compositionStart()',
        '(compositionend)': 'compositionEnd($event)',
    },
})
export class NumberDigitsDirective {
    private readonly field: HTMLInputElement = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
    private readonly document = inject(DOCUMENT);
    private valueBeforeComposition: string | null = null;

    protected beforeInput(event: InputEvent): void {
        if (!event.cancelable || event.isComposing || typeof event.data !== 'string') return;
        const text = numberText(event.data);
        if (text === event.data) return;
        event.preventDefault();
        this.insert(text);
    }

    protected compositionStart(): void {
        this.valueBeforeComposition = this.field.value;
    }

    // Some on-screen keyboards compose their digits, which cannot be cancelled in beforeInput.
    protected compositionEnd(event: CompositionEvent): void {
        const before = this.valueBeforeComposition;
        const text = numberText(event.data || '');
        this.valueBeforeComposition = null;
        if (text === event.data) return;
        setTimeout(() => {
            if (this.field.value === before) this.insert(text);
        });
    }

    // Inserts at the caret, keeps undo, and raises the input event that ngModel listens to.
    private insert(text: string): void {
        if (this.document.execCommand('insertText', false, text)) return;
        this.field.value += text;
        this.field.dispatchEvent(new Event('input', { bubbles: true }));
    }
}
