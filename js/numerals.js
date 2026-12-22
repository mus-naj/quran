/* Decimal digits of any script (٣ ۳ ३ ৩ ๓ ３ …) as the digits 0-9 that the rest of the site reads. */
var QuranNumerals = (function () {
    'use strict';

    var decimalDigit = /\p{Nd}/u;
    var otherDigits = /(?![0-9])\p{Nd}/gu;

    // Unicode encodes every decimal script as consecutive runs of ten, zero first, so the
    // distance from the start of the run gives the value without a table of scripts.
    function value(character) {
        var code = character.codePointAt(0), start = code;
        while (decimalDigit.test(String.fromCodePoint(start - 1))) start--;
        return String((code - start) % 10);
    }

    function toLatin(text) {
        return typeof text === 'string' ? text.replace(otherDigits, value) : text;
    }

    // Text typed or pasted into a number field. The Arabic decimal mark becomes a point, so
    // that ١٫٥ is rejected as a fraction instead of being read as 15.
    function numberText(text) {
        return toLatin(text).replace(/([0-9])\u066B(?=[0-9])/g, '$1.');
    }

    return {toLatin: toLatin, numberText: numberText};
}());

// Browsers silently drop digits of other scripts from <input type="number">. Replace them
// while they are being entered; the field, its limits and its validation stay the same.
myApp.directive('input', function () {
    return {
        restrict: 'E',
        link: function (scope, element, attributes) {
            if (attributes.type !== 'number') return;
            var field = element[0], valueBeforeComposition = null;

            // Inserts at the caret, keeps undo, and raises the input event Angular listens to.
            function insert(text) {
                if (document.execCommand('insertText', false, text)) return;
                field.value += text;
                field.dispatchEvent(new Event('input', {bubbles: true}));
            }

            field.addEventListener('beforeinput', function (event) {
                if (!event.cancelable || event.isComposing || typeof event.data !== 'string') return;
                var text = QuranNumerals.numberText(event.data);
                if (text === event.data) return;
                event.preventDefault();
                insert(text);
            });
            // Some on-screen keyboards compose their digits, which cannot be cancelled above.
            field.addEventListener('compositionstart', function () { valueBeforeComposition = field.value; });
            field.addEventListener('compositionend', function (event) {
                var before = valueBeforeComposition, text = QuranNumerals.numberText(event.data || '');
                valueBeforeComposition = null;
                if (text === event.data) return;
                setTimeout(function () { if (field.value === before) insert(text); });
            });
        }
    };
});
