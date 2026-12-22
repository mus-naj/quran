/* Decimal digits of any script (٣ ۳ ३ ৩ ๓ ３ …) as the digits 0-9 that the rest of the app reads. */
var decimalDigit = /\p{Nd}/u;
var otherDigits = /(?![0-9])\p{Nd}/gu;

// Unicode encodes every decimal script as consecutive runs of ten, zero first, so the
// distance from the start of the run gives the value without a table of scripts.
function value(character) {
    var code = character.codePointAt(0), start = code;
    while (decimalDigit.test(String.fromCodePoint(start - 1))) start--;
    return String((code - start) % 10);
}

export function toLatin(text) {
    return typeof text === 'string' ? text.replace(otherDigits, value) : text;
}

// Text typed or pasted into a number field. The Arabic decimal mark becomes a point, so
// that ١٫٥ is rejected as a fraction instead of being read as 15.
export function numberText(text) {
    return toLatin(text).replace(/([0-9])\u066B(?=[0-9])/g, '$1.');
}
