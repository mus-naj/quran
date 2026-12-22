describe('Digits of every script', function () {
    // Zero of a sample of scripts, including two outside the basic plane.
    var zeros = {arabic: 0x660, persian: 0x6F0, devanagari: 0x966, bengali: 0x9E6, tamil: 0xBE6, thai: 0xE50, tibetan: 0xF20,
        myanmar: 0x1040, khmer: 0x17E0, fullwidth: 0xFF10, adlam: 0x1E950, mathematicalMonospace: 0x1D7F6};
    function write(number, zero) {
        return String(number).replace(/\d/g, function (digit) { return String.fromCodePoint(zero + Number(digit)); });
    }

    it('converts all ten digits and leaves other text alone', function () {
        Object.keys(zeros).forEach(function (script) {
            expect(QuranNumerals.toLatin(write('0123456789', zeros[script]))).withContext(script).toBe('0123456789');
        });
        expect(QuranNumerals.toLatin('اجمع ٣ كلمات بعد «وَلَٰكِن» ۩ 12')).toBe('اجمع 3 كلمات بعد «وَلَٰكِن» ۩ 12');
        expect(QuranNumerals.toLatin(undefined)).toBeUndefined();
        expect(QuranNumerals.toLatin(5)).toBe(5);
    });

    it('keeps a fraction a fraction in number fields', function () {
        expect(QuranNumerals.numberText('١٫٥')).toBe('1.5');
        expect(QuranNumerals.numberText('٢٥٥')).toBe('255');
    });

    it('opens a verse reference written in any script', function () {
        var corpus = QuranQuestions.createCorpus(all_ayat, all_suwar);
        Object.keys(zeros).forEach(function (script) {
            var surah = write(2, zeros[script]), ayah = write(255, zeros[script]);
            [surah + ':' + ayah, 'ما نص الآية ' + ayah + ' من سورة البقرة؟'].forEach(function (question) {
                expect(corpus.reference(question)).withContext(question).toEqual([corpus.verse('2:255')]);
            });
        });
    });

    it('runs advanced links that use digits of other scripts', function () {
        function source(query) { return getRegexPatternForString(query, {}).source; }
        expect(source('(ـ)۱')).toBe(source('(ـ)1'));
        expect(source('(ـ)१')).toBe(source('(ـ)1'));
        expect(source('(?:ـ){٣,٥}')).toBe(source('(?:ـ){3,5}'));
    });

    it('filters the surah list by number', function () {
        angular.mock.module('myApp');
        angular.mock.inject(function ($controller, $rootScope, $httpBackend) {
            $httpBackend.whenGET(/^view\//).respond(200, '');
            var scope = $rootScope.$new();
            $controller('SurahCtrl', {$scope: scope});
            ['18', '١٨', '۱۸', '१८', '１８'].forEach(function (number) {
                scope.searchNumber = number;
                scope.$digest();
                expect(scope.filteredSuwar.map(function (surah) { return surah.order; })).withContext(number).toEqual([18]);
            });
            scope.searchNumber = '';
            scope.$digest();
            expect(scope.filteredSuwar.length).toBe(114);
        });
    });
});
