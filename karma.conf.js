// Karma configuration
// Generated on Fri Jan 26 2024 14:01:36 GMT+0300 (Arabian Standard Time)

module.exports = function(config) {
  config.set({

    // base path that will be used to resolve all patterns (eg. files, exclude)
    basePath: '',


    // frameworks to use
    // available frameworks: https://www.npmjs.com/search?q=keywords:karma-adapter
    frameworks: ['jasmine'],


    // list of files / patterns to load in the browser
    files: [
      'js/compatibility.js',
      'js/jquery-1.12.4.min.js',
      'js/angular.js',
      'js/angular-sanitize.min.js',
      'js/angular-route.js',
      'node_modules/angular-mocks/angular-mocks.js',
      'js/data.js',
      'js/query-builder.js',
      'js/d3.v7.min.js',
      'js/app.js',
      'js/numerals.js',
      'js/search-library.js',
      'js/search-assistant.js',
      'js/quran-questions.js',
      'js/quran-roots.js',
      'js/surah-statistics.js',
      'js/statistics-charts.js',
      'js/ayat-search-controller.spec.js',
      'js/numerals.spec.js',
      'js/query-builder.spec.js',
      'js/results-features.spec.js',
      'js/search-library.spec.js',
      'js/search-assistant.spec.js',
      'js/quran-questions.spec.js',
      'js/quran-roots.spec.js',
      'js/surah-statistics.spec.js',
      'js/statistics-charts.spec.js'
    ],


    // list of files / patterns to exclude
    exclude: [
    ],


    // preprocess matching files before serving them to the browser
    // available preprocessors: https://www.npmjs.com/search?q=keywords:karma-preprocessor
    preprocessors: {
    },


    // test results reporter to use
    // possible values: 'dots', 'progress'
    // available reporters: https://www.npmjs.com/search?q=keywords:karma-reporter
    reporters: ['progress'],


    // web server port
    port: 9876,


    // enable / disable colors in the output (reporters and logs)
    colors: true,


    // level of logging
    // possible values: config.LOG_DISABLE || config.LOG_ERROR || config.LOG_WARN || config.LOG_INFO || config.LOG_DEBUG
    logLevel: config.LOG_INFO,


    // enable / disable watching file and executing tests whenever any file changes
    autoWatch: true,


    // start these browsers
    // available browser launchers: https://www.npmjs.com/search?q=keywords:karma-launcher
    browsers: ['Chrome'],


    // Continuous Integration mode
    // if true, Karma captures browsers, runs the tests and exits
    singleRun: false,

    // Concurrency level
    // how many browser instances should be started simultaneously
    concurrency: Infinity
  })
}
