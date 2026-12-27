/**
 * Excel and Word files of the ayat found by a search, from the rows of QuranResults.ayahRows.
 * Both formats are ZIP archives of XML parts; the parts are stored uncompressed, so no library is needed.
 */

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const FONT = 'Times New Roman';

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function escapeXml(value) {
    return String(value ?? '')
        .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    return value;
});

function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
    return (crc ^ 0xffffffff) >>> 0;
}

/** A ZIP archive of [name, text] entries; names are ASCII. */
function zip(entries) {
    const encoder = new TextEncoder();
    const files = entries.map(([name, text]) => {
        const data = encoder.encode(text);
        return { name: encoder.encode(name), data, crc: crc32(data) };
    });
    const size = files.reduce((total, file) => total + 76 + 2 * file.name.length + file.data.length, 22);
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    let position = 0;
    const u16 = (value) => {
        view.setUint16(position, value, true);
        position += 2;
    };
    const u32 = (value) => {
        view.setUint32(position, value, true);
        position += 4;
    };
    const raw = (data) => {
        bytes.set(data, position);
        position += data.length;
    };
    // The fields that a file's own header and its directory entry share.
    const description = (file) => {
        u16(20); // version needed
        u16(0); // flags
        u16(0); // stored
        u16(0); // time
        u16(0x21); // 1 January 1980, the earliest date the format has
        u32(file.crc);
        u32(file.data.length);
        u32(file.data.length);
        u16(file.name.length);
        u16(0); // extra field
    };
    for (const file of files) {
        file.offset = position;
        u32(0x04034b50);
        description(file);
        raw(file.name);
        raw(file.data);
    }
    const directory = position;
    for (const file of files) {
        u32(0x02014b50);
        u16(20); // version made by
        description(file);
        u16(0); // comment
        u16(0); // disk
        u16(0); // internal attributes
        u32(0); // external attributes
        u32(file.offset);
        raw(file.name);
    }
    const directorySize = position - directory;
    u32(0x06054b50);
    u16(0);
    u16(0);
    u16(files.length);
    u16(files.length);
    u32(directorySize);
    u32(directory);
    u16(0);
    return bytes;
}

function contentTypes(parts) {
    return (
        XML +
        `<Types xmlns="${PACKAGE}/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        parts.map(([name, type]) => `<Override PartName="/${name}" ContentType="${type}"/>`).join('') +
        '</Types>'
    );
}

/** Relationships rId1, rId2, … in the order given, each [type, target, external]. */
function relationships(items) {
    return (
        XML +
        `<Relationships xmlns="${PACKAGE}/relationships">` +
        items
            .map(
                ([type, target, external], index) =>
                    `<Relationship Id="rId${index + 1}" Type="${OFFICE}/${type}" Target="${escapeXml(target)}"` +
                    `${external ? ' TargetMode="External"' : ''}/>`,
            )
            .join('') +
        '</Relationships>'
    );
}

const COLUMN_WIDTHS = [14, 11, 11, 90, 18, 48];
const TEXT_COLUMN = 3;
const LINK_COLUMN = 5;

/** A right-to-left sheet with a fixed, filterable heading row. The first row holds the headings. */
export function ayatWorkbook(rows) {
    const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const sheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    const reference = (column, row) => String.fromCharCode(65 + column) + (row + 1);
    const cell = (value, column, row) => {
        const style = row === 0 ? 1 : column === TEXT_COLUMN ? 2 : column === LINK_COLUMN ? 3 : 0;
        const start = `<c r="${reference(column, row)}" s="${style}"`;
        return typeof value === 'number'
            ? `${start}><v>${value}</v></c>`
            : `${start} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    };
    const links = rows.slice(1).map((row) => row[LINK_COLUMN]);
    const range = 'A1:' + reference(COLUMN_WIDTHS.length - 1, rows.length - 1);
    const sheet =
        XML +
        `<worksheet xmlns="${spreadsheet}" xmlns:r="${OFFICE}">` +
        // Printed sideways, with all the columns on one page.
        `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${range}"/>` +
        '<sheetViews><sheetView rightToLeft="1" workbookViewId="0">' +
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
        COLUMN_WIDTHS.map(
            (width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`,
        ).join('') +
        '</cols><sheetData>' +
        rows
            .map(
                (row, index) =>
                    `<row r="${index + 1}">${row.map((value, column) => cell(value, column, index)).join('')}</row>`,
            )
            .join('') +
        `</sheetData><autoFilter ref="${range}"/>` +
        (links.length
            ? '<hyperlinks>' +
              links
                  .map((_, index) => `<hyperlink ref="${reference(LINK_COLUMN, index + 1)}" r:id="rId${index + 1}"/>`)
                  .join('') +
              '</hyperlinks>'
            : '') +
        '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
    const font = (size, extra = '') => `<font>${extra}<sz val="${size}"/><name val="${FONT}"/></font>`;
    const format = (fontId, fillId, wrap) =>
        `<xf numFmtId="0" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">` +
        `<alignment vertical="top" readingOrder="2"${wrap ? ' wrapText="1"' : ''}/></xf>`;
    const styles =
        XML +
        `<styleSheet xmlns="${spreadsheet}"><fonts count="4">` +
        font(12) +
        font(12, '<b/>') +
        font(16) +
        `<font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="${FONT}"/></font>` +
        '</fonts><fills count="3"><fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFDCEBE4"/></patternFill></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        `<cellXfs count="4">${format(0, 0)}${format(1, 2)}${format(2, 0, true)}${format(3, 0)}</cellXfs>` +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        '</styleSheet>';
    return zip([
        [
            '[Content_Types].xml',
            contentTypes([
                ['xl/workbook.xml', sheetType + '.sheet.main+xml'],
                ['xl/worksheets/sheet1.xml', sheetType + '.worksheet+xml'],
                ['xl/styles.xml', sheetType + '.styles+xml'],
            ]),
        ],
        ['_rels/.rels', relationships([['officeDocument', 'xl/workbook.xml']])],
        [
            'xl/workbook.xml',
            XML +
                `<workbook xmlns="${spreadsheet}" xmlns:r="${OFFICE}"><sheets>` +
                '<sheet name="الآيات" sheetId="1" r:id="rId1"/></sheets></workbook>',
        ],
        [
            'xl/_rels/workbook.xml.rels',
            relationships([
                ['worksheet', 'worksheets/sheet1.xml'],
                ['styles', 'styles.xml'],
            ]),
        ],
        ['xl/styles.xml', styles],
        ['xl/worksheets/sheet1.xml', sheet],
        ['xl/worksheets/_rels/sheet1.xml.rels', relationships(links.map((link) => ['hyperlink', link, true]))],
    ]);
}

/** A right-to-left document with one paragraph for each ayah, followed by its surah and number as a link. */
export function ayatDocument(rows) {
    const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const wordType = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
    const ayat = rows.slice(1);
    const run = (text, properties = '') =>
        `<w:r><w:rPr>${properties}<w:rtl/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
    const paragraph = (contents, style) =>
        `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}<w:bidi/></w:pPr>${contents}</w:p>`;
    const body =
        paragraph(run('آيات من نتائج البحث في القرآن الكريم'), 'Title') +
        paragraph(run('عدد الآيات: ' + ayat.length)) +
        ayat
            .map(([surah, , verse, text, , link], index) =>
                paragraph(
                    run('﴿' + text.replace(/\s+/g, ' ') + '﴾ ') +
                        `<w:hyperlink r:id="rId${index + 2}">` +
                        run(`[${surah}: ${verse}]`, '<w:rStyle w:val="Hyperlink"/>') +
                        '</w:hyperlink>',
                    'Ayah',
                ),
            )
            .join('');
    const style = (type, id, name, contents, isDefault) =>
        `<w:style w:type="${type}"${isDefault ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${name}"/>` +
        `${contents}</w:style>`;
    const based = '<w:basedOn w:val="Normal"/>';
    const styles =
        XML +
        `<w:styles xmlns:w="${word}"><w:docDefaults><w:rPrDefault><w:rPr>` +
        `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:sz w:val="24"/><w:szCs w:val="24"/>` +
        '<w:lang w:val="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault></w:docDefaults>' +
        style('paragraph', 'Normal', 'Normal', '<w:pPr><w:spacing w:after="160"/></w:pPr>', true) +
        style(
            'paragraph',
            'Title',
            'Title',
            based +
                '<w:pPr><w:spacing w:after="120"/><w:jc w:val="center"/></w:pPr>' +
                '<w:rPr><w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr>',
        ) +
        style(
            'paragraph',
            'Ayah',
            'Ayah',
            based +
                '<w:pPr><w:keepLines/><w:spacing w:after="200" w:line="360" w:lineRule="auto"/></w:pPr>' +
                '<w:rPr><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr>',
        ) +
        style(
            'character',
            'Hyperlink',
            'Hyperlink',
            '<w:rPr><w:color w:val="0563C1"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:u w:val="single"/></w:rPr>',
        ) +
        '</w:styles>';
    return zip([
        [
            '[Content_Types].xml',
            contentTypes([
                ['word/document.xml', wordType + '.document.main+xml'],
                ['word/styles.xml', wordType + '.styles+xml'],
            ]),
        ],
        ['_rels/.rels', relationships([['officeDocument', 'word/document.xml']])],
        [
            'word/document.xml',
            XML +
                `<w:document xmlns:w="${word}" xmlns:r="${OFFICE}"><w:body>${body}<w:sectPr>` +
                '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" ' +
                'w:header="709" w:footer="709" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>',
        ],
        ['word/styles.xml', styles],
        [
            'word/_rels/document.xml.rels',
            relationships([['styles', 'styles.xml'], ...ayat.map((row) => ['hyperlink', row[LINK_COLUMN], true])]),
        ],
    ]);
}
