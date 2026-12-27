import { ayatDocument, ayatWorkbook } from '../src/app/core/office-files.mjs';

const rows = [
    ['السورة', 'رقم السورة', 'رقم الآية', 'نص الآية', 'مجموعات المطابقة', 'الرابط'],
    ['الفاتحة', 1, 2, 'قَالَ <رب> & "نص"\u0001', '1، 2', 'https://example.test/#!/surah?id=1&ayat=2'],
    ['البقرة', 2, 255, 'سطر\nثان', '3', 'https://example.test/#!/surah?id=2&ayat=255'],
];

/** The parts of a stored ZIP archive, read through its directory. */
function unzip(bytes) {
    const view = new DataView(bytes.buffer);
    const text = (start, length) => new TextDecoder().decode(bytes.subarray(start, start + length));
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    const parts = {};
    let entry = view.getUint32(end + 16, true);
    for (let left = view.getUint16(end + 10, true); left > 0; left--) {
        expect(view.getUint32(entry, true)).toBe(0x02014b50);
        const size = view.getUint32(entry + 24, true);
        const nameLength = view.getUint16(entry + 28, true);
        const offset = view.getUint32(entry + 42, true);
        expect(view.getUint32(offset, true)).toBe(0x04034b50);
        parts[text(entry + 46, nameLength)] = text(offset + 30 + nameLength, size);
        entry += 46 + nameLength;
    }
    expect(entry).toBe(end);
    return parts;
}

describe('Excel and Word files of the ayat', function () {
    it('writes a right-to-left sheet with numbers, escaped Arabic text and links', function () {
        const parts = unzip(ayatWorkbook(rows));
        const sheet = parts['xl/worksheets/sheet1.xml'];
        expect(sheet).toContain('rightToLeft="1"');
        expect(sheet.match(/<row /g).length).toBe(3);
        expect(sheet).toContain('<c r="C3" s="0"><v>255</v></c>');
        expect(sheet).toContain('>قَالَ &lt;رب&gt; &amp; &quot;نص&quot;</t>');
        expect(sheet).toContain('<autoFilter ref="A1:F3"/>');
        expect(sheet).toContain('<hyperlink ref="F3" r:id="rId2"/>');
        expect(parts['xl/worksheets/_rels/sheet1.xml.rels']).toContain(
            'Target="https://example.test/#!/surah?id=2&amp;ayat=255" TargetMode="External"',
        );
    });
    it('writes a right-to-left document with each ayah and its linked reference', function () {
        const parts = unzip(ayatDocument(rows));
        const body = parts['word/document.xml'];
        expect(body).toContain('عدد الآيات: 2');
        expect(body).toContain('﴿قَالَ &lt;رب&gt; &amp; &quot;نص&quot;﴾ ');
        expect(body).toContain('﴿سطر ثان﴾ ');
        expect(body).toContain('[البقرة: 255]');
        expect(body.match(/<w:p>/g).length).toBe(body.match(/<w:bidi\/><\/w:pPr>/g).length);
        expect(parts['word/_rels/document.xml.rels']).toContain('Id="rId3"');
    });
});
